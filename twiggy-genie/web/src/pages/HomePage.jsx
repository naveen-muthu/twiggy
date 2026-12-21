/**
 * Minimal starter landing page for Twiggy Genie.
 * Displays the application title and tagline without dashboard or sample data.
 */
function HomePage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-6">
      <div className="text-center max-w-xl">
        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-white">
          Twiggy <span className="text-emerald-400">Genie</span>
        </h1>
        <p className="mt-4 text-lg sm:text-xl text-slate-400">
          Your AI Food Ordering Assistant
        </p>
      </div>
    </main>
  );
}

export default HomePage;
