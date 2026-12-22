"""Export aligned WAV stems + portable REAPER projects, lyrics and provenance."""
import argparse
import io
import json
from pathlib import Path
import zipfile
import soundfile as sf
from audio_pipeline import lrc_text


def quote(text):
    return '"' + str(text).replace('\\', '/').replace('"', "'").replace('\n', ' ') + '"'


def reaper_project(duration, lines):
    rows = ['<REAPER_PROJECT 0.1 7.0 1', '  SAMPLERATE 44100', '  TEMPO 120']
    # Tempo is a project grid default; audio is not time-stretched or beat-mapped.
    for index, line in enumerate(lines, 1):
        rows.append(f'  MARKER {index} {line["start"]:.6f} {quote(line["text"])} 0')
    for stem in ['mix', 'vocals', 'drums', 'bass', 'other']:
        rows += ['  <TRACK', f'    NAME {quote(stem + (" (reference)" if stem == "mix" else ""))}',
                 f'    MUTESOLO {1 if stem == "mix" else 0} 0 0',
                 '    VOLPAN 1 0 1 -1', '    <ITEM', '      POSITION 0', '      SOFFS 0',
                 f'      LENGTH {duration:.9f}', '      VOLPAN 1 0 1 -1', '      PLAYRATE 1 1 0 -1 0 0.0025',
                 '      <SOURCE WAVE', f'        FILE "audio/{stem}.wav"', '      >', '    >', '  >']
    return '\n'.join(rows + ['>']) + '\n'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    args = parser.parse_args()
    config_file = Path(args.config)
    config = json.loads(config_file.read_text(encoding='utf-8'))
    target = config_file.with_suffix('.zip')
    manifest = {'format': 'DAW interchange bundle', 'project': config['project'], 'versions': [],
                'audio': '44.1kHz stereo float32 WAV, aligned at time zero',
                'note': 'Estimated stems, not original studio multitracks. No MIDI or native instrument plugins.'}
    with zipfile.ZipFile(target.with_suffix('.zip.part'), 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as bundle:
        for index, version in enumerate(config['versions'], 1):
            run = Path(version['run'])
            analysis = run / 'analysis'
            project = json.loads((analysis / 'project.json').read_text(encoding='utf-8'))
            folder = f'version-{index:02}'
            manual = analysis / 'alignment-manual.json'
            aligned = manual if manual.exists() else analysis / 'alignment-mix.json'
            lines = json.loads(aligned.read_text(encoding='utf-8'))['lines']
            duration = project['checks']['duration_seconds']
            for stem in ['mix', 'vocals', 'drums', 'bass', 'other']:
                source = analysis / 'source.wav' if stem == 'mix' else analysis / 'stems' / 'htdemucs' / 'source' / f'{stem}.wav'
                info = sf.info(source)
                if info.samplerate != 44100 or info.channels != 2:
                    raise RuntimeError('导出前需确认所有音轨均为44.1kHz双声道')
                # Copy float32 stems directly; convert the reference mix to the same container format.
                if info.subtype == 'FLOAT':
                    bundle.write(source, f'{folder}/audio/{stem}.wav')
                else:
                    data, rate = sf.read(source, dtype='float32', always_2d=True)
                    out = io.BytesIO()
                    sf.write(out, data, rate, format='WAV', subtype='FLOAT')
                    bundle.writestr(f'{folder}/audio/{stem}.wav', out.getvalue())
            entry = {'version_id': version['id'], 'label': version['label'], 'source': version['source'],
                     'title': project['title'], 'model': project.get('model'), 'duration': duration,
                     'lyrics': 'manual' if manual.exists() else 'automatic_unverified', 'folder': folder}
            manifest['versions'].append(entry)
            bundle.writestr(f'{folder}/project.rpp', reaper_project(duration, lines))
            bundle.writestr(f'{folder}/lyrics.lrc', lrc_text(lines))
            bundle.writestr(f'{folder}/lyrics.txt', '\n'.join(line['text'] for line in lines))
            bundle.writestr(f'{folder}/version.json', json.dumps(entry, ensure_ascii=False, indent=2))
            bundle.writestr(f'{folder}/checks.json', (analysis / 'checks.json').read_bytes())
            request = run / 'request.json'
            if request.exists():
                payload = json.loads(request.read_text(encoding='utf-8'))
                bundle.writestr(f'{folder}/prompt.txt', payload.get('prompt', ''))
        bundle.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
        bundle.writestr('导入说明.txt',
            '通用DAW：将同一version目录中的audio/*.wav一起拖入，全部从0秒开始。\n'
            'mix.wav是参考混音，试听四条分离轨时请将参考混音静音，避免叠加。\n'
            'REAPER：解压完整目录，再打开对应版本的project.rpp；参考混音已静音。\n'
            '工程120 BPM仅为默认网格，不代表检测到歌曲速度；音频不作变速。\n'
            '歌词使用最后保存的手动校正，否则使用自动对齐结果，需试听检查。\n'
            '这是音频交换包，不包含原生MIDI、虚拟乐器、插件或DAW专有工程。\n')
    target.with_suffix('.zip.part').replace(target)
    print(str(target))


if __name__ == '__main__':
    main()
