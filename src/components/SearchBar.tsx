import { IconSearch, IconX } from "../Icons";

interface Props {
  value: string;
  onChange: (v: string) => void;
}

export default function SearchBar({ value, onChange }: Props) {
  return (
    <div className="search-wrap">
      <IconSearch />
      <input
        className="search-input"
        type="text"
        placeholder="Buscar por título, artista o disco…"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Buscar canciones"
      />
      {value && (
        <button className="search-clear" onClick={() => onChange("")} aria-label="Limpiar búsqueda">
          <IconX />
        </button>
      )}
    </div>
  );
}
