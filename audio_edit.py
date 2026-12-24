"""Deterministic PCM edits. No model inference; source files are immutable."""
import argparse
import json
from pathlib import Path
import numpy as np
import soundfile as sf


def lfilter(num, den, audio, axis=0):
    import torch
    import torchaudio.functional as AF
    torch.set_num_threads(4)
    samples = torch.from_numpy(np.asarray(audio, dtype='float64').T.copy())
    return AF.lfilter(samples, torch.tensor(den), torch.tensor(num), clamp=False).numpy().T


def inside(root, relative):
    file = (root / relative).resolve()
    if not file.is_relative_to(root.resolve()):
        raise ValueError('音频路径越界')
    return file


def envelope(length, edge):
    result = np.ones(length, dtype=np.float64)
    edge = min(edge, length // 2)
    if edge:
        ramp = np.linspace(0, 1, edge)
        result[:edge] = ramp
        result[-edge:] = ramp[::-1]
    return result[:, None]


def edit(source, destination, tool, args):
    source, destination = Path(source), Path(destination)
    project = json.loads((source / 'analysis/project.json').read_text(encoding='utf-8'))
    tracks, files, rate = {}, {}, None
    for track in project['tracks']:
        # Use the exact decoded PCM used for separation, never re-encode the MP3.
        relative = 'analysis/source.wav' if track['id'] == 'mix' else track['file']
        audio, sr = sf.read(inside(source, relative), dtype='float32', always_2d=True)
        if rate is not None and (sr != rate or audio.shape != tracks['mix'].shape):
            raise ValueError('音轨采样率、声道或帧数不一致，需先重新解析')
        rate = sr
        tracks[track['id']] = audio
        files[track['id']] = relative
    mix = tracks['mix']
    a, b = [round(t * rate) for t in args['range']]
    if not 0 <= a < b <= len(mix):
        raise ValueError('修改范围超出音频')
    output = {name: audio.copy() for name, audio in tracks.items()}
    target = args.get('track', 'mix')
    if target not in tracks:
        raise ValueError('目标音轨不存在')
    cut = tool == 'audio.cut'
    join = 0
    if cut:
        join = round(args['crossfade_ms'] / 1000 * rate)
        if a < join or len(mix) - b < join or b - a == len(mix):
            raise ValueError('裁切两侧需留出足够的交叉淡化空间')
        for name, audio in tracks.items():
            if join:
                weight = np.linspace(0, 1, join)[:, None]
                seam = audio[a-join:a] * (1-weight) + audio[b:b+join] * weight
                output[name] = np.concatenate((audio[:a-join], seam, audio[b+join:])).astype('float32')
            else:
                output[name] = np.concatenate((audio[:a], audio[b:]))
    else:
        segment = tracks[target][a:b].astype('float64')
        edge = round(args.get('edge_ms', 20) / 1000 * rate)
        if tool == 'audio.gain':
            changed = segment * 10 ** (args['gain_db'] / 20)
            changed = segment + (changed-segment) * envelope(b-a, edge)
        elif tool == 'audio.fade':
            ramp = np.linspace(0, 1, b-a)[:, None]
            gain = ramp if args['direction'] == 'in' else 1-ramp
            changed = segment * gain
        elif tool == 'audio.eq':
            # RBJ peaking EQ. Filter state is warmed from left context, then
            # only the window delta is written with an internal edge envelope.
            frequency, q, db = args['frequency_hz'], args['q'], args['gain_db']
            if frequency >= rate / 2:
                raise ValueError('EQ频率需低于奈奎斯特频率')
            A = 10 ** (db / 40)
            omega = 2*np.pi*frequency/rate
            alpha = np.sin(omega)/(2*q)
            num = np.array([1+alpha*A, -2*np.cos(omega), 1-alpha*A])
            den = np.array([1+alpha/A, -2*np.cos(omega), 1-alpha/A])
            begin = max(0, a-rate)
            filtered = lfilter(num/den[0], den/den[0], tracks[target][begin:b], axis=0)[a-begin:]
            changed = segment + (filtered-segment) * envelope(b-a, edge)
        else:
            raise ValueError('未知音频工具')
        delta = changed - segment
        output[target][a:b] = changed.astype('float32')
        if target != 'mix':
            output['mix'][a:b] = (mix[a:b].astype('float64') + delta).astype('float32')
        elif tool in ('audio.gain', 'audio.fade'):
            # Keep the stem view consistent with a mix-wide gain envelope.
            if tool == 'audio.gain':
                gain = 1 + (10 ** (args['gain_db']/20)-1)*envelope(b-a, edge)
            for name in output:
                if name != 'mix':
                    output[name][a:b] = (tracks[name][a:b]*gain).astype('float32')
        elif target == 'mix':
            for name in output:
                if name != 'mix':
                    begin = max(0, a-rate)
                    original = tracks[name][a:b].astype('float64')
                    filtered = lfilter(num/den[0], den/den[0], tracks[name][begin:b], axis=0)[a-begin:]
                    output[name][a:b] = (original + (filtered-original)*envelope(b-a, edge)).astype('float32')
    if not all(np.isfinite(audio).all() for audio in output.values()):
        raise ValueError('输出出现非有限采样值')
    peak = float(np.max(np.abs(output['mix'])))
    original_peak = float(np.max(np.abs(mix)))
    if peak > max(1, original_peak) + 1e-6:
        raise ValueError('修改产生超出满幅的峰值，请降低增益；未自动归一化整首')
    checks = []
    for name in tracks:
        left_end = a-join if cut else a
        right_start = b+join if cut else b
        left = np.array_equal(output[name][:left_end], tracks[name][:left_end])
        suffix = tracks[name][right_start:]
        right = np.array_equal(output[name][-len(suffix):], suffix) if len(suffix) else True
        checks.append({'track': name, 'prefix_exact': left, 'suffix_exact': right})
    if not all(c['prefix_exact'] and c['suffix_exact'] for c in checks):
        raise ValueError('窗外保持检查失败')
    out = destination / 'analysis'
    out.mkdir(parents=True, exist_ok=True)
    new_tracks = []
    for name, audio in output.items():
        relative = 'analysis/source.wav' if name == 'mix' else f'analysis/stems/htdemucs/source/{name}.wav'
        file = destination / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        sf.write(file, audio, rate, subtype='FLOAT')
        # Verify the written file as well as the in-memory buffer.
        decoded, decoded_rate = sf.read(file, dtype='float32', always_2d=True)
        if decoded_rate != rate or not np.array_equal(decoded, audio):
            raise ValueError('无损写回核验失败')
        blocks = np.array_split(np.max(np.abs(audio), axis=1), min(1000, len(audio)))
        new_tracks.append({'id': name, 'file': relative, 'duration': len(audio)/rate,
                           'frames': len(audio), 'sample_rate': rate, 'channels': audio.shape[1],
                           'peaks': [round(float(np.max(v)), 5) for v in blocks]})
    duration = len(output['mix'])/rate
    report = {'passed': True, 'comparison': 'decoded_float32_pcm',
              'time_mapping': 'suffix_shifted_after_cut' if cut else 'same_sample_positions',
              'source_range': [a/rate, b/rate], 'crossfade_seconds': join/rate,
              'removed_seconds': (b-a+join)/rate if cut else 0,
              'tracks': checks, 'peak': peak, 'human_listening_verified': False}
    block = max(1, rate // 10)
    quiet = [np.sqrt(np.mean(output['mix'][i:i+block].astype('float64') ** 2)) < 1e-3
             for i in range(0, len(output['mix']), block)]
    intervals, begin = [], None
    for i, is_quiet in enumerate(quiet + [False]):
        if is_quiet and begin is None:
            begin = i
        elif not is_quiet and begin is not None:
            if i-begin >= 20:
                intervals.append({'start': begin*.1, 'end': min(i*.1, duration)})
            begin = None
    checks_base = {'duration_seconds': duration, 'sample_rate': rate, 'channels': mix.shape[1],
                   'peak': peak, 'near_full_scale_sample_ratio': float(np.mean(np.abs(output['mix']) >= .999)),
                   'quiet_intervals_below_minus60db_longer_than_2s': intervals,
                   'stem_frame_counts_match': True, 'quiet_intervals_recomputed': True}
    project.update(run_id=destination.name, model='edited', tracks=new_tracks, checks=checks_base,
                   parent_version=source.name, edit_report=report, lyrics_need_review=cut)
    (out / 'project.json').write_text(json.dumps(project, ensure_ascii=False), encoding='utf-8')
    (out / 'edit-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    (out / 'checks.json').write_text(json.dumps(checks_base), encoding='utf-8')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    config = json.loads(Path(parser.parse_args().config).read_text(encoding='utf-8'))
    edit(**config)
