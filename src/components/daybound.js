import '../styles/style.css';

function DayBound() {
  return (
    <main className="project-page project-page--daybound">
      <header className="project-hero">
        <div>
          <p className="project-eyebrow">Native iPhone + iPad app</p>
          <h1>DayBound</h1>
          <p className="project-lede">
            A travel workspace that brings planning, reservations, daily itineraries, and group logistics into one calm, useful place.
          </p>
        </div>
        <img className="project-icon" src="/images/daybound/icon.png" alt="DayBound app icon" />
      </header>

      <div className="screenshot-pair">
        <figure className="project-shot project-shot--phone">
          <img src="/images/daybound/planner.png" alt="DayBound trip planner with travel preferences" />
          <figcaption>Trip planning captures the details that make an itinerary useful, not just a list of places.</figcaption>
        </figure>
        <figure className="project-shot project-shot--phone">
          <img src="/images/daybound/today.png" alt="DayBound Today view showing the current itinerary" />
          <figcaption>Today turns a saved trip into an operational schedule with the next activity and travel context.</figcaption>
        </figure>
      </div>

      <section className="project-story">
        <div>
          <p className="project-eyebrow">The product idea</p>
          <h2>A trip is more than the planning phase</h2>
        </div>
        <p>
          Most travel tools help with one moment—discovery, booking, or a static itinerary. DayBound is designed around the whole trip. It gives travelers a workspace for deciding where to go, importing reservation details, organizing shared responsibilities, and then seeing exactly what matters today.
        </p>
      </section>

      <section className="feature-grid" aria-label="DayBound features">
        <article>
          <span>01</span>
          <h3>Plan with context</h3>
          <p>Shape an itinerary around dates, pace, interests, accessibility needs, budget, and the way a group actually wants to travel.</p>
        </article>
        <article>
          <span>02</span>
          <h3>Operate the trip</h3>
          <p>Keep itinerary details, maps, reservations, tasks, packing, and the day’s next activity inside the same trip workspace.</p>
        </article>
        <article>
          <span>03</span>
          <h3>Work offline first</h3>
          <p>Guest mode is a complete local product, while accounts can add authenticated collaboration and secure sharing.</p>
        </article>
      </section>

      <section className="project-build">
        <div>
          <p className="project-eyebrow">Under the hood</p>
          <h2>Native on the device, guarded at the boundary</h2>
        </div>
        <p>
          DayBound is built in SwiftUI with MapKit and a Node.js service for itinerary generation and travel operations. Provider credentials stay on the server, account features fail closed when their configuration is incomplete, and local guest data remains useful without a network connection. The project is an exercise in making a feature-rich system feel simple without pretending the edge cases do not exist.
        </p>
        <ul className="tech-list" aria-label="DayBound technologies">
          <li>Swift</li><li>SwiftUI</li><li>MapKit</li><li>Node.js</li><li>Firebase</li><li>REST APIs</li>
        </ul>
      </section>
    </main>
  );
}

export default DayBound;
