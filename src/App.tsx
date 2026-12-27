import "./index.css";

const featuredPackages = [
  {
    name: "nuvanta-ui",
    description: "Reusable interface components for Nuvanta projects.",
    version: "1.0.0",
    tag: "UI",
  },
  {
    name: "nuvanta-core",
    description: "Core utilities for applications built with Nuvanta.",
    version: "1.0.0",
    tag: "Core",
  },
  {
    name: "nuvanta-icons",
    description: "A collection of icons for Nuvanta applications.",
    version: "1.0.0",
    tag: "Design",
  },
];

function App() {
  return (
    <div className="site-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Nuvanta Registry home">
          <span className="brand-mark">N</span>
          <span>Nuvanta<span className="brand-light"> Registry</span></span>
        </a>
        <nav className="navigation" aria-label="Main navigation">
          <a className="active" href="#packages">Packages</a>
          <a href="#about">About</a>
          <a href="https://github.com/ThatBobo/nuvanta-registry">GitHub</a>
        </nav>
      </header>

      <main>
        <section className="hero">
          <div className="hero-content">
            <span className="eyebrow"><span className="status-dot" /> THE NUVANTA ECOSYSTEM</span>
            <h1>Packages for your<br /><span>next idea.</span></h1>
            <p className="hero-copy">
              Discover packages built for Nuvanta. Explore tools, components,
              and utilities made to work together.
            </p>
            <a className="primary-button" href="#packages">Explore packages <span>→</span></a>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="orbit orbit-three" />
            <div className="core-logo">N</div>
            <span className="orbit-label label-top">BUILD</span>
            <span className="orbit-label label-bottom">SHARE</span>
          </div>
        </section>

        <section className="search-section" id="packages">
          <div>
            <span className="section-kicker">DISCOVER</span>
            <h2>Explore packages</h2>
            <p className="section-copy">Find the building blocks for your next project.</p>
          </div>
          <div className="search-box">
            <span aria-hidden="true">⌕</span>
            <input type="search" placeholder="Search packages..." aria-label="Search packages" />
            <kbd>⌘ K</kbd>
          </div>
        </section>

        <section className="package-grid" aria-label="Featured packages">
          {featuredPackages.map((pkg) => (
            <article className="package-card" key={pkg.name}>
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
            </article>
          ))}
        </section>

        <section className="about-strip" id="about">
          <div>
            <span className="section-kicker">ONE ECOSYSTEM</span>
            <h2>Built to work together.</h2>
          </div>
          <p>
            Nuvanta packages are designed for a shared ecosystem, making it
            easier to discover and use tools across your projects.
          </p>
        </section>
      </main>

      <footer className="footer">
        <a className="brand footer-brand" href="/">
          <span className="brand-mark">N</span>
          <span>Nuvanta<span className="brand-light"> Registry</span></span>
        </a>
        <span>Package discovery for the Nuvanta ecosystem.</span>
        <span>© 2026 Nuvanta</span>
      </footer>
    </div>
  );
}

export default App;
