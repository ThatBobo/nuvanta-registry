function Hero() {
  return (
    <section className="hero">
      <div className="hero-content">
        <span className="eyebrow">
          <span className="status-dot" /> THE NUVANTA ECOSYSTEM
        </span>
        <h1>
          Packages for your
          <br />
          <span>next idea.</span>
        </h1>
        <p className="hero-copy">
          Discover packages built for Nuvanta. Explore tools, components,
          and utilities made to work together.
        </p>
        <a className="primary-button" href="#packages">
          Explore packages <span>→</span>
        </a>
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
  );
}

export default Hero;
