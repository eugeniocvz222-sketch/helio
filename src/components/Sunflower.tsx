/** Pétalo que apunta hacia arriba, entre dos radios medidos desde el centro. */
function petal(inner: number, outer: number, width: number): string {
  const a = -(inner + (outer - inner) * 0.35);
  const b = -(inner + (outer - inner) * 0.75);
  return `M0 ${-inner}C${width} ${a} ${width * 0.8} ${b} 0 ${-outer}C${-width * 0.8} ${b} ${-width} ${a} 0 ${-inner}Z`;
}

interface PetalsProps {
  count: number;
  inner: number;
  outer: number;
  width: number;
}

/** Dos capas de pétalos: la de atrás, más oscura, asoma entre la de delante. */
export function Petals({ count, inner, outer, width }: PetalsProps) {
  const step = 360 / count;
  const layer = (offset: number, tip: number, fill: string) =>
    Array.from({ length: count }, (_, i) => (
      <path key={`${fill}${i}`} d={petal(inner, tip, width)} fill={fill} transform={`rotate(${i * step + offset})`} />
    ));
  return (
    <>
      {layer(step / 2, outer, "#a97c26")}
      {layer(0, outer * 0.96, "#d9a93f")}
    </>
  );
}

const SEEDS = Array.from({ length: 34 }, (_, i) => {
  // Espiral de semillas como la de un girasol real.
  const angle = i * 2.39996;
  const r = 3 * Math.sqrt(i);
  return { x: r * Math.cos(angle), y: r * Math.sin(angle) };
});

/** Girasol decorativo con tallo opcional. */
export default function Sunflower({ className, stem = false }: { className?: string; stem?: boolean }) {
  return (
    <svg className={className} viewBox={stem ? "-62 -62 124 200" : "-62 -62 124 124"} aria-hidden="true">
      {stem && (
        <>
          <path d="M0 20C-3 60 2 100 0 138" fill="none" stroke="#5d6b3f" strokeWidth="4" />
          <path d="M0 82C-14 68 -28 68 -40 78C-28 90 -14 90 0 82Z" fill="#4f5c36" />
          <path d="M0 112C14 96 30 96 44 104C32 118 14 120 0 112Z" fill="#5d6b3f" />
        </>
      )}
      <Petals count={16} inner={14} outer={60} width={9} />
      <circle r="21" fill="#5a4030" />
      <circle r="19" fill="#45301f" />
      {SEEDS.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r="0.9" fill="#7a5a40" />
      ))}
    </svg>
  );
}
