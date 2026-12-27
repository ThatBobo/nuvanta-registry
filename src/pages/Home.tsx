import AboutSection from "../components/AboutSection";
import Footer from "../components/Footer";
import NavBar from "../components/NavBar";
import Hero from "../components/Hero";
import PackageCard from "../components/PackageCard";
import PackageSearch from "../components/PackageSearch";
import { packages } from "../data/packages";

function Home() {
  return (
    <div className="site-shell">
      <NavBar />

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
          {packages.map((pkg) => (
            <PackageCard key={pkg.name} pkg={pkg} />
          ))}
        </section>

        <AboutSection />
      </main>

      <Footer />
    </div>
  );
}

export default Home;
