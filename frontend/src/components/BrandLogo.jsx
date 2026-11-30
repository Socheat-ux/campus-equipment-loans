import { Link } from "react-router-dom";

export default function BrandLogo({ className = "" }) {
  return (
    <Link to="/" className="brand-logo-link" aria-label="Home">
      <img className={`brand-logo${className ? ` ${className}` : ""}`} src="/cadt-logo.png" alt="CADT" />
    </Link>
  );
}
