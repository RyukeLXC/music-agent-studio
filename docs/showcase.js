// Keep one media source playing at a time for listening comparisons.
const media = [...document.querySelectorAll('audio, video')];
for (const player of media) {
  player.addEventListener('play', () => {
    for (const other of media) if (other !== player) other.pause();
  });
}
