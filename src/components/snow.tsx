const FLAKES = Array.from({ length: 22 }, (_, i) => ({
  left: (i * 47) % 100, size: 10 + ((i * 7) % 14), dur: 9 + ((i * 5) % 11), delay: -((i * 3) % 12), ch: i % 4 === 0 ? "✻" : "❄",
}));
export function Snow() {
  return (
    <div className="snow" aria-hidden>
      {FLAKES.map((f, i) => (
        <span key={i} style={{ left: `${f.left}%`, fontSize: f.size, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s` }}>{f.ch}</span>
      ))}
    </div>
  );
}
