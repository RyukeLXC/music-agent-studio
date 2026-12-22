"""Import portable previews for browsing without downloading separation/ASR models."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from audio_pipeline import setup_ffmpeg, analyze, write_json


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--storage-dir',default=str(ROOT))
    args=parser.parse_args()
    storage=Path(args.storage_dir).resolve()
    ffmpeg=setup_ffmpeg()
    rows=[('01-first-generation','2026-12-22T01-08-07-518Z','今晚大声唱'),
          ('02-graduation-farewell','2026-12-22T01-26-08-075Z','干杯吧，这一夜')]
    for folder,identifier,title in rows:
        run=storage/'runs'/identifier
        if run.exists():
            print(f'已有版本，跳过：{identifier}')
            continue
        source=ROOT/'examples'/folder
        run.mkdir(parents=True)
        shutil.copy2(source/'song.mp3',run/'song-1.mp3')
        shutil.copy2(source/'lyrics.txt',run/'song-1-lyric.txt')
        write_json(run/'request.json',{'model':'v4.5','task_type':'normal',
                   'prompt':(source/'prompt.txt').read_text(encoding='utf-8').strip(),'n':1})
        output=run/'analysis'
        output.mkdir()
        subprocess.run([ffmpeg,'-y','-v','error','-i',str(run/'song-1.mp3'),
                        '-ar','44100','-ac','2','-c:a','pcm_f32le',str(output/'source.wav')],check=True)
        import soundfile as sf
        duration=sf.info(output/'source.wav').duration
        write_json(run/'task.json',{'id':identifier,'task_type':'normal','create_at':0,'choices':[
            {'id':identifier,'status':'done','title':title,'duration':duration}]})
        if folder=='02-graduation-farewell':
            stems=output/'stems/htdemucs/source'
            stems.mkdir(parents=True)
            for stem in ['vocals','drums','bass','other']:
                subprocess.run([ffmpeg,'-y','-v','error','-i',str(source/f'{stem}.mp3'),
                     '-ar','44100','-ac','2','-c:a','pcm_f32le',str(stems/f'{stem}.wav')],check=True)
            for name in ['alignment-mix.json','alignment-vocals.json','alignment-comparison.json',
                         'lyrics-mix.lrc','lyrics-vocals.lrc']:
                shutil.copy2(source/name,output/name)
            analyze(run,output,ffmpeg,stems)
            project=json.loads((output/'project.json').read_text(encoding='utf-8'))
            project['demo_compressed_stems']=True
            write_json(output/'project.json',project)
        print(f'已导入：{title}')
    print('启动：node server.mjs；打开 http://127.0.0.1:8790')


if __name__=='__main__':
    main()
