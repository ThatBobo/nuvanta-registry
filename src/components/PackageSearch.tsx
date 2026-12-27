function PackageSearch() {
  return (
    <div className="search-box">
      <span aria-hidden="true">⌕</span>
      <input
        type="search"
        placeholder="Search packages..."
        aria-label="Search packages"
      />
      <kbd>⌘ K</kbd>
    </div>
  );
}

export default PackageSearch;
