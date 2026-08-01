import '../styles/style.css';

function PersonalProjects() {
  return (
    <>

      <main>
        <br />
        <h1>Personal Projects</h1>
        <p>
            This is where I document the products and experiments I build outside of work—from native iOS apps to machine-learning projects and focused web tools.
        </p>

        <div>
          <a href="/strengthplan" className="main-card">
            <strong>StrengthPlan — iPhone &amp; Apple Watch Training App</strong>
          </a>
        </div>

        <div>
          <a href="/daybound" className="main-card">
            <strong>DayBound — Native Travel Planning App</strong>
          </a>
        </div>

        <div>
          <a href="/wordle-solver" className="main-card">
            <strong>Wordle Solver</strong>
          </a>
        </div>

        <div>
          <a href="/rock-paper-scissors" className="main-card">
            <strong>Rock Paper Scissors Game</strong>
          </a>
        </div>

        <div>
          <a href="/calculator" className="main-card">
            <strong>Calculator App</strong>
          </a>
        </div>

        <div>
          <a href="/coin-flip" className="main-card">
            <strong>Coin Flip</strong>
          </a>
        </div>

      </main>
    </>
  );
}

export default PersonalProjects;
