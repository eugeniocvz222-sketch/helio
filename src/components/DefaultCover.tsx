import { normalizeText } from "../utils";

interface Props {
  name: string;
  size?: number;
}

/** Portada por defecto generada con CSS a partir del nombre del disco. */
export default function DefaultCover({ name, size }: Props) {
  const n = normalizeText(name);
  // Generar colores a partir del nombre
  let hash = 0;
  for (let i = 0; i < n.length; i++) {
    hash = n.charCodeAt(i) + ((hash << 5) - hash);
  }
  // Solo tonos tierra y ocre, para que combinen con el resto
  const hue1 = 18 + (Math.abs(hash) % 40);
  const hue2 = hue1 + 15;
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

  const style: React.CSSProperties = {
    width: size ?? "100%",
    height: size ?? "100%",
    background: `linear-gradient(135deg, hsl(${hue1}, 28%, 22%), hsl(${hue2}, 32%, 32%))`,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: size ? size * 0.28 : 28,
    fontWeight: 700,
    color: "#e9e2d3",
    fontFamily: "Georgia, serif",
    userSelect: "none",
  };

  return (
    <div style={style} aria-label={`Portada de ${name}`}>
      {initials}
    </div>
  );
}
