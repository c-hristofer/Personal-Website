import '../styles/style.css'

function HomePage() {
  return (
    <>

      <main>
        <br />
        <h1>Welcome to My Website</h1>
        <p>
          I’m Christofer Piedra, an engineer working at the intersection of networks, secure systems, and software products.
          <br />
          <br />
          My professional path has moved from IoT and cybersecurity research into network-focused work at Kennedy Space Center. Outside of work, I build native Apple-platform apps and full-stack products that turn complicated workflows into dependable, approachable tools.
        </p>
        <img
          className="profile-image"
          src="./images/christofer.jpeg"
          alt="Photo of me"
        />

        <div>
          <h2>Selected work</h2>

          <a href="/strengthplan" className="main-card">
            StrengthPlan — Native Training App
          </a>

          <a href="/daybound" className="main-card">
            DayBound — Travel Planning App
          </a>

          <a href="/flightpath" className="main-card">
            FlightPath (Social Media Platform)
          </a>

          <a href="/fellowship-information" className="main-card">
            Summer Undergraduate Research Fellowship 2024
          </a>

          <a href="/basketball-predictor" target="_blank" rel="noopener noreferrer" className="main-card">
            Neural Net and Random Forest Basketball Predictor
          </a>

          <a href="/wordle-solver" target="_blank" rel="noopener noreferrer" className="main-card">
            Entropy-Based Wordle Solver
          </a>

        </div>
      </main>
    </>
  );
}

export default HomePage;
