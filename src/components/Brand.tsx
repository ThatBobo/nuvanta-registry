type BrandProps = {
  footer?: boolean;
};

function Brand({ footer = false }: BrandProps) {
  return (
    <a
      className={`brand${footer ? " footer-brand" : ""}`}
      href="/"
      aria-label="Nuvanta Registry home"
    >
      <span className="brand-mark">N</span>
      <span>
        Nuvanta<span className="brand-light"> Registry</span>
      </span>
    </a>
  );
}

export default Brand;
