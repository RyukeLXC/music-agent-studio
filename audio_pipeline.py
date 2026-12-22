"""Local, sequential four-stem separation and known-lyrics alignment experiment."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.environ.setdefault('TORCH_HOME', str(ROOT / '.cache' / 'torch'))
os.environ.setdefault('XDG_CACHE_HOME', str(ROOT / '.cache'))
os.environ.setdefault('HF_HOME', str(ROOT / '.cache' / 'huggingface'))
os.environ.setdefault('OMP_NUM_THREADS', '6')


def write_json(file, data):
    file.parent.mkdir(parents=True, exist_ok=True)
    tmp = file.with_suffix(file.suffix + '.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(file)


def setup_ffmpeg():
    import imageio_ffmpeg
    folder = ROOT / '.tools' / 'ffmpeg' / 'bin'
    folder.mkdir(parents=True, exist_ok=True)
    exe = folder / 'ffmpeg.exe'
    if not exe.exists():
        shutil.copy2(imageio_ffmpeg.get_ffmpeg_exe(), exe)
    os.environ['PATH'] = str(folder) + os.pathsep + os.environ.get('PATH', '')
    return str(exe)


def pcm(ffmpeg, audio, rate=16000):
    import numpy as np
    result = subprocess.run([ffmpeg, '-v', 'error', '-i', str(audio), '-ac', '1',
                             '-ar', str(rate), '-f', 'f32le', 'pipe:1'],
                            check=True, stdout=subprocess.PIPE)
    return np.frombuffer(result.stdout, dtype=np.float32).copy()


def progress(stage, label):
    print('MUSIC_PROGRESS ' + json.dumps({'stage': stage, 'label': label}, ensure_ascii=False), flush=True)


def prepare_upload(run, output, ffmpeg):
    meta_file = run / 'upload.json'
    if not meta_file.exists():
        return
    meta = json.loads(meta_file.read_text(encoding='utf-8'))
    source = run / meta['file']
    wave = output / 'source.wav'
    if not wave.exists():
        subprocess.run([ffmpeg, '-y', '-v', 'error', '-i', str(source), '-t', '1201',
                        '-ar', '44100', '-ac', '2', '-c:a', 'pcm_f32le', str(wave)], check=True)
    import soundfile as sf
    info = sf.info(wave)
    if info.duration <= 0 or info.duration > 1200:
        raise RuntimeError('当前支持20分钟以内的音频，请选择较短文件。')
    if not (run / 'song-1.mp3').exists():
        subprocess.run([ffmpeg, '-y', '-v', 'error', '-i', str(wave),
                        '-codec:a', 'libmp3lame', '-b:a', '192k', str(run / 'song-1.mp3')], check=True)
    task = json.loads((run / 'task.json').read_text(encoding='utf-8'))
    task['choices'][0]['duration'] = info.duration
    write_json(run / 'task.json', task)


def ensure_lyrics(run, output, ffmpeg, stems, model_name):
    lyric_file = run / 'song-1-lyric.txt'
    if lyric_file.exists() and lyric_file.read_text(encoding='utf-8').strip():
        return
    if (run / 'upload.json').exists():
        upload = json.loads((run / 'upload.json').read_text(encoding='utf-8'))
        if upload.get('instrumental'):
            lyric_file.write_text('', encoding='utf-8')
            return
    progress('transcribing', '识别上传音频中的歌词')
    import torch
    import stable_whisper
    torch.set_num_threads(6)
    model = stable_whisper.load_model(model_name, device='cpu',
                download_root=str(ROOT / '.cache' / 'whisper'))
    result = model.transcribe(pcm(ffmpeg, stems / 'vocals.wav'), language='zh',
                              fp16=False, verbose=False, condition_on_previous_text=False)
    raw = result.to_dict()
    write_json(output / 'transcription.json', {'raw': raw, 'human_verified': False,
               'note': 'Automatic singing transcription may hallucinate or omit lyrics. Verify by listening.'})
    text = '\n'.join(seg['text'].strip() for seg in raw['segments'] if seg['text'].strip())
    lyric_file.write_text(text, encoding='utf-8')
    del model


def separate(run, output, ffmpeg):
    target = output / 'stems' / 'htdemucs' / 'source'
    names = ['vocals', 'drums', 'bass', 'other']
    if all((target / f'{name}.wav').exists() for name in names):
        print('四轨已存在，复用结果。', flush=True)
        return target
    source = output / 'source.wav'
    if not source.exists():
        subprocess.run([ffmpeg, '-y', '-v', 'error', '-i', str(run / 'song-1.mp3'),
                        '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', str(source)], check=True)
    # Demucs is run in a separate process, so memory is released before alignment.
    started = time.monotonic()
    code = "import torch; torch.set_num_threads(6); from demucs.separate import main; main()"
    subprocess.run([sys.executable, '-u', '-c', code, '-n', 'htdemucs', '-d', 'cpu',
                    '--segment', '7', '--shifts', '1', '--float32',
                    '-o', str(output / 'stems'), str(source)], check=True)
    write_json(output / 'separation-metrics.json', {
        'model': 'htdemucs', 'device': 'cpu', 'segment_seconds': 7, 'shifts': 1,
        'elapsed_seconds': round(time.monotonic() - started, 2),
        'outputs': {name: str(target / f'{name}.wav') for name in names},
        'note': 'Estimated separated sources, not original studio tracks. No human quality rating yet.'})
    return target


def lyrics(run):
    return '\n'.join(line.strip() for line in (run / 'song-1-lyric.txt').read_text(encoding='utf-8').splitlines()
                     if line.strip() and not re.fullmatch(r'\[.*?\]', line.strip()))


def lrc_text(lines):
    def stamp(seconds):
        ticks = max(0, round(float(seconds) * 100))
        minutes, remainder = divmod(ticks, 6000)
        sec, hundredth = divmod(remainder, 100)
        return f'[{minutes:02}:{sec:02}.{hundredth:02}]'
    return '\n'.join(stamp(line['start']) + line['text'] for line in lines) + '\n'


def align(run, output, ffmpeg, stems, model_name):
    import torch
    import stable_whisper
    torch.set_num_threads(6)
    text = lyrics(run)
    (output / 'lyrics-clean.txt').write_text(text, encoding='utf-8')
    if not text.strip():
        for name in ['mix', 'vocals']:
            write_json(output / f'alignment-{name}.json', {'model': model_name, 'input': name,
                       'source_lyrics': '', 'lines': [], 'human_verified': False})
            (output / f'lyrics-{name}.lrc').write_text('', encoding='utf-8')
        write_json(output / 'alignment-comparison.json', {'line_counts': {'mix': 0, 'vocals': 0}, 'lines': []})
        return
    model = None
    results = {}
    for name, audio in [('mix', run / 'song-1.mp3'), ('vocals', stems / 'vocals.wav')]:
        progress('aligning_' + name, '对齐原曲歌词' if name == 'mix' else '对齐人声轨歌词')
        target = output / f'alignment-{name}.json'
        if target.exists():
            data = json.loads(target.read_text(encoding='utf-8'))
            if data.get('model') == model_name and data.get('source_lyrics') == text:
                results[name] = data
                print(f'复用 {name} 对齐结果。', flush=True)
                continue
        if model is None:
            model = stable_whisper.load_model(model_name, device='cpu',
                        download_root=str(ROOT / '.cache' / 'whisper'))
        started = time.monotonic()
        print(f'开始对齐 {name} / {model_name}', flush=True)
        result = model.align(pcm(ffmpeg, audio), text, language='zh', original_split=True,
                             nonspeech_skip=None, max_word_dur=6.0, verbose=False)
        if result is None:
            raise RuntimeError(f'{name} 对齐未返回结果')
        raw = result.to_dict()
        lines = [{'start': float(seg['start']), 'end': float(seg['end']), 'text': seg['text'].strip()}
                 for seg in raw['segments']]
        data = {'model': model_name, 'input': name, 'source_lyrics': text,
                'elapsed_seconds': round(time.monotonic() - started, 2),
                'lines': lines, 'raw': raw, 'human_verified': False}
        write_json(target, data)
        (output / f'lyrics-{name}.lrc').write_text(lrc_text(lines), encoding='utf-8')
        results[name] = data
    compare = []
    for index, (mix, vocal) in enumerate(zip(results['mix']['lines'], results['vocals']['lines'])):
        reasons = []
        if abs(mix['start'] - vocal['start']) > 1.0:
            reasons.append('start_disagreement_over_1s')
        if mix['end'] <= mix['start'] or vocal['end'] <= vocal['start']:
            reasons.append('non_positive_duration')
        if max(mix['end'] - mix['start'], vocal['end'] - vocal['start']) > 12:
            reasons.append('line_duration_over_12s_check_held_note_or_instrumental')
        compare.append({'line': index + 1, 'text': mix['text'], 'same_text': mix['text'] == vocal['text'],
                        'mix_start': mix['start'], 'vocals_start': vocal['start'],
                        'start_difference_seconds': round(abs(mix['start'] - vocal['start']), 3),
                        'needs_review': bool(reasons), 'review_reasons': reasons})
    write_json(output / 'alignment-comparison.json', {
        'note': 'Disagreement indicates review priority, not which result is correct. Singing accuracy is not verified.',
        'line_counts': {name: len(value['lines']) for name, value in results.items()}, 'lines': compare})


def analyze(run, output, ffmpeg, stems):
    import numpy as np
    import soundfile as sf
    task = json.loads((run / 'task.json').read_text(encoding='utf-8'))
    song = task['choices'][0]
    tracks = []
    for name, file in [('mix', run / 'song-1.mp3')] + [(n, stems / f'{n}.wav') for n in ['vocals', 'drums', 'bass', 'other']]:
        samples = pcm(ffmpeg, file)
        # Use contiguous buckets; browser displays normalized peaks, actual gain stays unchanged.
        groups = np.array_split(samples, 1600)
        peaks = [round(float(np.max(np.abs(g))), 5) if len(g) else 0 for g in groups]
        info = {'id': name, 'file': file.relative_to(run).as_posix(), 'duration': len(samples) / 16000,
                'peaks': peaks, 'peak_mono_16k': float(np.max(np.abs(samples))),
                'rms_mono_16k': float(np.sqrt(np.mean(samples ** 2)))}
        if name != 'mix':
            source_info = sf.info(file)
            info.update(sample_rate=source_info.samplerate, channels=source_info.channels, frames=source_info.frames)
        tracks.append(info)
    # Inspect original decoded stereo PCM for clipping indicators and sustained silence.
    stereo_file = output / 'source.wav'
    source, rate = sf.read(stereo_file, dtype='float32', always_2d=True)
    block = rate // 10
    rms = np.array([np.sqrt(np.mean(source[i:i+block] ** 2)) for i in range(0, len(source), block)])
    quiet = rms < 10 ** (-60 / 20)
    intervals, begin = [], None
    for i, is_quiet in enumerate(list(quiet) + [False]):
        if is_quiet and begin is None:
            begin = i
        elif not is_quiet and begin is not None:
            if i - begin >= 20:
                intervals.append({'start': round(begin * .1, 2), 'end': round(min(i * .1, len(source) / rate), 2)})
            begin = None
    checks = {'duration_seconds': len(source) / rate, 'sample_rate': rate, 'channels': source.shape[1],
              'peak': float(np.max(np.abs(source))),
              'near_full_scale_sample_ratio': float(np.mean(np.abs(source) >= .999)),
              'quiet_intervals_below_minus60db_longer_than_2s': intervals,
              'stem_frame_counts_match': len({t.get('frames') for t in tracks if t['id'] != 'mix'}) == 1,
              'note': 'Signal checks do not establish perceptual quality; full-scale samples are an indicator, not proof of clipping.'}
    write_json(output / 'checks.json', checks)
    request_file = run / 'request.json'
    request = json.loads(request_file.read_text(encoding='utf-8')) if request_file.exists() else {}
    write_json(output / 'project.json', {'title': song.get('title', '未命名作品'), 'run_id': run.name,
               'model': request.get('model', 'uploaded'), 'tracks': tracks, 'checks': checks,
               'lyrics_source': 'transcribed' if (output / 'transcription.json').exists() else 'provided',
               'alignments': {n: f'analysis/alignment-{n}.json' for n in ['mix', 'vocals']},
               'edit_capabilities': {'generate': 'verified', 'extend_v45': 'unverified', 'inpaint': 'unverified'}})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--run', default=str(ROOT / 'runs' / '2026-12-22T01-26-08-075Z'))
    parser.add_argument('--stage', choices=['all', 'separate', 'align', 'analyze'], default='all')
    parser.add_argument('--model', default='small', choices=['tiny', 'base', 'small', 'medium'])
    args = parser.parse_args()
    run = Path(args.run).resolve()
    output = run / 'analysis'
    output.mkdir(parents=True, exist_ok=True)
    ffmpeg = setup_ffmpeg()
    stems = output / 'stems' / 'htdemucs' / 'source'
    if args.stage in ['all', 'separate']:
        progress('preparing', '读取音频与准备解析')
        prepare_upload(run, output, ffmpeg)
        progress('separating', '分离人声、鼓、贝斯与其他乐器')
        stems = separate(run, output, ffmpeg)
    if args.stage in ['all', 'align']:
        ensure_lyrics(run, output, ffmpeg, stems, args.model)
        align(run, output, ffmpeg, stems, args.model)
    if args.stage in ['all', 'analyze']:
        progress('checking', '检查音频并生成波形')
        analyze(run, output, ffmpeg, stems)
    progress('complete', '解析完成')
    print(f'完成：{output}', flush=True)


if __name__ == '__main__':
    main()
