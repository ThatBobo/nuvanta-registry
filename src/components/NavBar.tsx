import Brand from "./Brand";

function NavBar() {
  return (
    <header className="topbar">
      <Brand />
      <nav className="navigation" aria-label="Main navigation">
        <a className="active" href="#packages">Packages</a>
        <a href="#about">About</a>
        <a href="/account">Account</a>
        <a href="https://github.com/ThatBobo/nuvanta-registry">GitHub</a>
      </nav>
    </header>
  );
}

export default NavBar;
