import '../styles/style.css';

function WorkRelated() {
  return (
    <main className="career-page">
      <header className="career-hero">
        <p className="project-eyebrow">Career</p>
        <h1>Network Systems Engineer at Kennedy Space Center</h1>
        <p className="project-lede">
          I work for Aetos Systems supporting network infrastructure at Kennedy Space Center. My work includes Ciena core switches, Juniper network hardware, infrastructure upgrades, troubleshooting, and support for daily and critical operations. Outside of work, I build native apps for Apple platforms.
        </p>
      </header>

      <section className="career-section">
        <div>
          <p className="project-eyebrow">What I bring</p>
          <h2>A systems-oriented skill set</h2>
        </div>
        <div className="skill-grid">
          <article className="skill-card">
            <h3>Networking &amp; infrastructure</h3>
            <p>Network fundamentals, Linux environments, troubleshooting, packet analysis, Wireshark, Zeek, and the practical work of keeping connected systems understandable and dependable.</p>
          </article>
          <article className="skill-card">
            <h3>Security &amp; automation</h3>
            <p>Intrusion-detection research, secure data pipelines, Python automation, repeatable testing, and a security-first mindset shaped by work with IoT and private cellular networks.</p>
          </article>
          <article className="skill-card">
            <h3>Software product development</h3>
            <p>Swift and SwiftUI, React, JavaScript, Node.js, Firebase, AWS, SQL, API design, and the product judgment needed to turn technical capabilities into tools people can use.</p>
          </article>
        </div>
      </section>

      <section className="career-section career-path">
        <div>
          <p className="project-eyebrow">Career path</p>
          <h2>From research labs to operational networks</h2>
        </div>
        <p>
          I began in business, then added computer science because I wanted to understand and build the systems behind the products and organizations I was learning about. At Florida Atlantic University, I moved into engineering lab support, graduate-level teaching, and cybersecurity research focused on traffic analysis and Zeek-based detection. Today, that foundation informs my work in a network-centered environment at Kennedy Space Center—and the direction I’m continuing to grow in.
        </p>
      </section>

      <section className="career-links" aria-label="Career links">
        <a className="main-card" href="/docs/Resume.pdf" target="_blank" rel="noopener noreferrer">
          <strong>View my resume</strong>
        </a>
        <a className="main-card" href="/reccomendations">
          <strong>Read recommendations</strong>
        </a>
        <a className="main-card" href="https://www.github.com/c-hristofer" target="_blank" rel="noopener noreferrer">
          <strong>Explore my GitHub</strong>
        </a>
        <a className="main-card" href="https://www.linkedin.com/in/christofer-piedra" target="_blank" rel="noopener noreferrer">
          <strong>Connect on LinkedIn</strong>
        </a>
      </section>
    </main>
  );
}

export default WorkRelated;
