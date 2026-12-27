import NavBar from "../components/NavBar";
import Footer from "../components/Footer";
import { packages } from "../data/packages";

function PackageDetails() {
  const packageName = decodeURIComponent(window.location.pathname.split("/").filter(Boolean).at(-1) ?? "");
  const pkg = packages.find((item) => item.name === packageName);

  if (!pkg) {
    return (
      <div className="site-shell">
        <NavBar />
        <main className="detail-page">
          <span className="section-kicker">PACKAGE NOT FOUND</span>
          <h1>We couldn't find that package.</h1>
          <p className="detail-copy">Check the package name or return to the package directory.</p>
          <a className="primary-button" href="/#packages">Browse packages <span>→</span></a>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="site-shell">
      <NavBar />
      <main className="detail-page">
        <a className="back-link" href="/#packages">← All packages</a>
        <div className="detail-heading">
          <div className="package-icon detail-icon">{pkg.name.slice(8, 9).toUpperCase()}</div>
          <span className="package-tag">{pkg.tag}</span>
        </div>
        <span className="section-kicker">PACKAGE</span>
        <h1>{pkg.name}</h1>
        <p className="detail-copy">{pkg.description}</p>

        <section className="detail-panel">
          <div>
            <span className="detail-label">Latest version</span>
            <strong>v{pkg.version}</strong>
          </div>
          <div>
            <span className="detail-label">Package type</span>
            <strong>{pkg.tag}</strong>
          </div>
        </section>

        <section className="detail-panel install-panel">
          <span className="section-kicker">INSTALLATION</span>
          <h2>Install this package</h2>
          <p className="detail-copy">Nuvanta package installation instructions will appear here once the registry publishing API is connected.</p>
          <code className="install-command">nuvanta add {pkg.name}</code>
          <span className="detail-note">Package information shown here is currently sample data.</span>
        </section>
      </main>
      <Footer />
    </div>
  );
}

export default PackageDetails;
