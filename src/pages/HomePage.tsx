import AboutSection from "../components/AboutSection";
import Footer from "../components/Footer";
import Header from "../components/Header";
import Hero from "../components/Hero";
import PackageCard, { type PackageInfo } from "../components/PackageCard";
import PackageSearch from "../components/PackageSearch";

const featuredPackages: PackageInfo[] = [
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

function HomePage() {
  return (
    <div className="site-shell">
      <Header />

      <main>
        <Hero />

        <section className="search-section" id="packages">
          <div>
            <span className="section-kicker">DISCOVER</span>
            <h2>Explore packages</h2>
            <p className="section-copy">
              Find the building blocks for your next project.
            </p>
          </div>
          <PackageSearch />
        </section>

        <section className="package-grid" aria-label="Featured packages">
          {featuredPackages.map((pkg) => (
            <PackageCard key={pkg.name} pkg={pkg} />
          ))}
        </section>

        <AboutSection />
      </main>

      <Footer />
    </div>
  );
}

export default HomePage;
