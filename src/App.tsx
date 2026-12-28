import "./App.css";
import Home from "./pages/Home";
import PackageDetails from "./pages/PackageDetails";
import Account from "./pages/Account";

function App() {
  const path = window.location.pathname;

  if (path === "/account") {
    return <Account />;
  }

  if (path.startsWith("/packages/")) {
    return <PackageDetails />;
  }

  return <Home />;
}

export default App;
