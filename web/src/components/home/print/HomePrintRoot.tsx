import { resumeFromMarkdown } from "@/data/resume-from-markdown.generated";
import type { ResumeDocument } from "@/lib/parse-resume-markdown";
import { contactHref } from "@/lib/resume-contact";

export const RESUME_STYLES = `
  .resume-document { color: #202124; font-family: var(--font-instrument-sans), Arial, sans-serif; font-size: 13.5px; line-height: 1.3; }
  .resume-document * { box-sizing: border-box; }
  .resume-document .resume-page { width: 8.5in; margin: 20px auto; padding: 14mm; background: #fff; }
  .resume-document h1 { margin: 0; font-size: 28px; line-height: 1.15; }
  .resume-document .resume-title { margin-top: 4px; font-size: 16px; font-weight: 600; }
  .resume-document .resume-contacts { font-size: 12px; }
  .resume-document a { color: inherit; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
  .resume-document a:hover { color: #285d7b; }
  .resume-document a:focus-visible { outline: 2px solid #285d7b; outline-offset: 3px; }
  .resume-document ::selection { color: #fff; background: #285d7b; }
  .resume-document h2 { margin: 16px 0 7px; font-size: 17px; line-height: 1.2; break-after: avoid; }
  .resume-document h3 { margin: 0; font-size: 14px; font-weight: 700; line-height: 1.35; break-after: avoid; }
  .resume-document p { margin: 4px 0 0; }
  .resume-document .resume-job { margin-top: 10px; break-inside: avoid; }
  .resume-document .resume-dates { margin-top: 1px; font-size: 12px; }
  .resume-document ul { margin: 4px 0 0; padding-left: 17px; }
  .resume-document li { margin: 3px 0; }
  .resume-document .resume-project { margin: 10px 0; break-inside: avoid; }
  .resume-document .resume-project p { margin-top: 3px; }
  .resume-document .resume-project h3, .resume-document .resume-project p { display: inline; }
  .resume-document .resume-community-entry { margin-top: 8px; break-inside: avoid; }
  .resume-document .resume-section-intro { break-after: avoid; }
  .resume-document .resume-skills { padding: 0; list-style: none; }
  .resume-document .resume-skills li { margin: 4px 0; }
  .resume-document .resume-education { padding: 0; list-style: none; }
  .resume-document .resume-education li { margin: 4px 0; }
  @media screen and (max-width: 840px) {
    .resume-document .resume-page { width: 100%; min-height: 0; margin: 0; padding: 24px; }
    .resume-document .resume-page + .resume-page { padding-top: 0; }
    .resume-document { font-size: 16px; line-height: 1.5; }
    .resume-document h3 { font-size: 16px; }
    .resume-document .resume-dates, .resume-document .resume-contacts { font-size: 14px; }
  }
  @page { size: letter; margin: 12mm; }
  @media print {
    html, body { margin: 0 !important; background: #fff !important; }
    .resume-document { line-height: 1.2; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .resume-document .resume-page { width: auto; margin: 0; padding: 0; }
    .resume-document p:not(.resume-dates) { margin-top: 2px; }
    .resume-document h2 { margin-top: 10px; }
    .resume-document .resume-job, .resume-document .resume-community-entry { margin-top: 6px; }
    .resume-document .resume-project { margin-block: 4px; }
  }
`;

export function HomePrintRoot({
  document: doc = resumeFromMarkdown,
}: {
  document?: ResumeDocument;
}) {
  const location = doc.contact.find(([label]) => label === "Location")?.[1];
  return (
    <article
      className="resume-document print-only"
      aria-label="Max Carter résumé"
    >
      <style>{RESUME_STYLES}</style>
      <div className="resume-page page-wrapper">
        <header>
          <h1>{doc.nameLine}</h1>
          <p className="resume-title">{doc.titleLine}</p>
          <p>{location}</p>
          <p className="resume-contacts">
            <a href={doc.siteHref}>undivisible.dev</a>
            {doc.contact
              .filter(([label]) => label !== "Location")
              .map(([label, value]) => (
                <span key={label}>
                  {" | "}
                  <a href={contactHref(label, value)}>
                    {value
                      .replace(/^https?:\/\/(www\.)?/, "")
                      .replace(/\/$/, "")}
                  </a>
                </span>
              ))}
          </p>
        </header>
        <h2>Summary</h2>
        <p>{doc.summary}</p>
        <h2>Experience</h2>
        {doc.experience.map((job) => (
          <section className="resume-job" key={`${job.org}-${job.role}`}>
            <h3>
              {job.role} | {job.org}
            </h3>
            <p className="resume-dates">{job.time}</p>
            <ul>
              {job.bullets.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </section>
        ))}
        {doc.projectSections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            {section.intro && (
              <p className="resume-section-intro">{section.intro}</p>
            )}
            {section.items.map((project) => (
              <section className="resume-project" key={project.name}>
                <h3>
                  {project.href ? (
                    <a href={project.href}>{project.name}</a>
                  ) : (
                    project.name
                  )}
                </h3>
                {project.desc !== project.name && (
                  <p>
                    {" — "}
                    {project.descSegments.length
                      ? project.descSegments.map((segment, index) =>
                          segment.type === "link" ? (
                            <a key={index} href={segment.href}>
                              {segment.label}
                            </a>
                          ) : (
                            segment.value
                          ),
                        )
                      : project.desc}
                  </p>
                )}
              </section>
            ))}
          </section>
        ))}
        <h2>Core expertise</h2>
        <ul className="resume-skills">
          {doc.skills.map(([label, value]) => (
            <li key={label}>
              <strong>{label}:</strong> {value}
            </li>
          ))}
        </ul>
        <h2>Education &amp; competitions</h2>
        <ul className="resume-education">
          {doc.education.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        {doc.community.length > 0 && (
          <section>
            <h2>Community Leadership &amp; Volunteering</h2>
            {doc.community.map((entry) => {
              const [title, ...description] = entry.split(" — ");
              return (
                <section className="resume-community-entry" key={entry}>
                  <h3>{title}</h3>
                  <p>{description.join(" — ")}</p>
                </section>
              );
            })}
          </section>
        )}
        {(doc.humanLanguages.length > 0 || doc.interests.length > 0) && (
          <section aria-label="Languages and interests">
            <p>
              <strong>Languages:</strong> {doc.humanLanguages.join(", ")}
            </p>
            <p>
              <strong>Interests:</strong> {doc.interests.join(", ")}
            </p>
          </section>
        )}
      </div>
    </article>
  );
}
