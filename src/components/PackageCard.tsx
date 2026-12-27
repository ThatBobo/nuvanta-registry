export type PackageInfo = {
  name: string;
  description: string;
  version: string;
  tag: string;
};

type PackageCardProps = {
  pkg: PackageInfo;
};

function PackageCard({ pkg }: PackageCardProps) {
  return (
    <a className="package-card package-card-link" href={`/packages/${encodeURIComponent(pkg.name)}`}>
      <div className="card-top">
        <div className="package-icon">{pkg.name.slice(8, 9).toUpperCase()}</div>
        <span className="package-tag">{pkg.tag}</span>
      </div>
      <h3>{pkg.name}</h3>
      <p>{pkg.description}</p>
      <div className="card-footer">
        <span>v{pkg.version}</span>
        <span className="package-link">View package <span>→</span></span>
      </div>
    </a>
  );
}

export default PackageCard;
