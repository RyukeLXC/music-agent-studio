"""Measured signal features, not a perceptual music-quality score."""
import argparse
import json
from pathlib import Path
import numpy as np
import soundfile as sf
from audio_edit import inside


def analyze(run, selected_range):
    run=Path(run)
    project=json.loads((run/'analysis/project.json').read_text(encoding='utf-8'))
    results={}
    for track in project['tracks']:
        relative='analysis/source.wav' if track['id']=='mix' else track['file']
        with sf.SoundFile(inside(run,relative)) as audio:
            rate=audio.samplerate
            a,b=[round(t*rate) for t in selected_range]
            if not 0<=a<b<=len(audio):
                raise ValueError('分析范围超出无损音频时长')
            audio.seek(a)
            segment=audio.read(b-a,dtype='float32',always_2d=True)
        if not np.isfinite(segment).all():
            raise ValueError('音频含非有限采样值')
        power=float(np.mean(segment.astype('float64')**2))
        peak=float(np.max(np.abs(segment)))
        mono=np.mean(segment,axis=1)
        window=min(16384,len(mono))
        offsets=np.linspace(0,max(0,len(mono)-window),min(24,max(1,len(mono)//window)),dtype=int)
        spectrum=np.zeros(window//2+1)
        for offset in offsets:
            spectrum+=np.abs(np.fft.rfft(mono[offset:offset+window]*np.hanning(window)))**2
        frequencies=np.fft.rfftfreq(window,1/rate)
        total=float(np.sum(spectrum))
        bands={f'{low}-{high}Hz':float(np.sum(spectrum[(frequencies>=low)&(frequencies<high)])/(total or 1))
               for low,high in [(20,200),(200,2000),(2000,6000),(6000,20000)]}
        results[track['id']]={'rms_dbfs':10*np.log10(power) if power>0 else None,
            'peak':peak,'peak_dbfs':20*np.log10(peak) if peak>0 else None,
            'near_full_scale_ratio':float(np.mean(np.abs(segment)>=.999)),
            'spectral_centroid_hz':float(np.sum(frequencies*spectrum)/total) if total else None,
            'band_energy_fraction':bands,'frames':len(segment),'sample_rate':rate}
    return {'source_version':run.name,'range':selected_range,'tracks':results,
        'method':'decoded PCM RMS/peak; at most 24 Hann-window FFT samples per track',
        'human_listening_verified':False,
        'limits':'RMS is not perceived loudness. Spectral features do not prove aggression, emotion, performance quality or absence of separation bleed.'}


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--run',required=True)
    parser.add_argument('--range',nargs=2,type=float,required=True)
    parser.add_argument('--output',required=True)
    args=parser.parse_args()
    result=analyze(args.run,args.range)
    output=Path(args.output)
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8')
