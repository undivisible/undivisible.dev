# Max Carter · 祁明思

**Software Engineer | Systems & ML Infrastructure** · [undivisible.dev](https://undivisible.dev/)

Systems engineer building compilers, OSes, native runtimes and production backends, with measurable cost and conversion impact. Self-taught; building since eight, full-time since 17.

## Contact

|          |                                             |
| -------- | ------------------------------------------- |
| Email    | max@tsc.hk                                  |
| GitHub   | github.com/undivisible                      |
| LinkedIn | https://www.linkedin.com/in/ihatemaxcarter/ |
| Location | Kuala Lumpur, Malaysia · Hong Kong          |

## Experience

### Software Engineer — Chert (YC P26)

_October 2026 - present_

- Reduced FaceTime call pickup from 3–4 seconds to 200–300 ms; separately cut stack latency over 80%.
- Built rootless iOS 15–18 call/media daemon hooks and macOS private-API dylib injection, virtual microphone/camera drivers and multi-account call control.
- Built onboarding and SDK foundations, making onboarding nearly instant and cutting per-customer cost approximately 82%, from about 1,100 to about 200.
- Operated 10+ servers with hundreds of profiles; refactored the production Swift worker, added CI, HTML streaming and screen control, and prototyped VM-per-account orchestration in Rust/Swift.

### CTO — Twenify / MOMO GLOBAL LLC

_August 2026 - present_

- Sole engineer owning product, payments, subscriptions, security and production operations; migrated services to Cloudflare Workers/D1 and built deployment, recovery and monitoring tooling.
- Reduced running costs to less than one-thirtieth of their previous level; recovered thousands of dollars in Stripe costs by repairing inherited payments code.
- Cut loading times 10% and increased conversions 2–3×.

### Member of Technical Staff — Omi (Based Hardware)

_July 2026 - October 2026_

- Merged 187 PRs from other authors; consolidated three Linux ports into one Electron codebase and built v5 React Native/C++ rewrite foundations.
- Unified duplicated Rust/Node services in Python; removed dead Flutter UI and duplicate helpers; fixed asynchronous migration-lock lifetimes.
- Built permission-governed macOS/iOS tools and grant-scoped PostgreSQL reads; fixed private-account context leaking into group chats.
- With one colleague, cut compute/app-hosting costs approximately $11,800/month (37%). Company context: ARR grew $3M to roughly $10–11M during this period.
- Platform context, December 2026: approximately 350,000 users and 14k GitHub stars.

### Co-Founder CTO — The Arkie Company

_February 2026 - June 2026_

- Owned technical direction and delivery of custom AI for SMBs, turning hours-long workflows into seconds.

### Systems and Product Architect — Gizzmo Electronics

_October 2024 - present_

- Built the automotive electronics website and Bluetooth companion app: iOS/Android, firmware integration and e-commerce. Redesigned the entire brand identity, packaging, manuals and digital experience.

## Selected systems projects

Independent work through Software Corporation (Hong Kong) Limited.

- **Oppo/OnePlus firmware recovery** — Recovered a soft-bricked device without documentation: reverse-engineered vendor flashing/validation, diagnosed model/package mismatches, rebuilt compatible firmware from multiple releases, and traced boot loops to OCDT calibration data. Restored the original backup, boot, IMEI and modem functionality.
- **[Mainrun](https://github.com/undivisible/mainrun/tree/final)** — Achieved [0.9746 validation loss](https://github.com/undivisible/mainrun/blob/final/mainrun/logs/run_final.log), 44.4% below baseline and the best comparable published result across Maincode's public GitHub forks. Built a from-scratch C++/MLX GPT training pipeline: transformer, tokenizer, data loading, optimizers, schedules, checkpoints and training loop.
- **[Inauguration](https://inauguration.tsc.hk)** — Polyglot compiler for OS/embedded and high-level programming: shared Core IR, owned AArch64/x86_64 native backends, JIT and C-ABI interoperability.
- **Lyceus** — Designed/trained custom C++ transformer/text-diffusion models with persistent neural memory and parallel generation that revisits tokens. Prototyped compatible-checkpoint weight hot-swapping mid-generation, retaining partial output. Controlled tests retained corrected facts across restarts without chat replay or base-weight changes.
- **[Space](https://github.com/softwarecorporation/space)** — Ground-up operating system that runs macOS, iOS, Linux and Windows applications.
- **[Wax](https://github.com/plyght/wax)** — Homebrew-compatible Rust package manager with thousands of users: formulae, bottles, casks, parallel installs and lockfiles without Ruby or Git.
- **[Alpenglow](https://alpenglow.tsc.hk)** — Diskless musl Linux with an immutable root. FAST build: 0.6-second boot under x86_64 KVM, 4.4 MB kernel and approximately 17 MB RAM.
- **[Crepuscularity](https://crepuscularity.undivisible.dev)** — Compiles web templates to GPU-accelerated Rust/GPUI desktops, HTML, terminals and extensions; approximately 50k crate-family downloads (December 2026). Native mobile in development.
- **Cupboard** — Building a plug-and-play personal cloud on hardware you own, designed to carry files, photos, clipboard history, browser state and AI context across devices so you can pick up where you left off.

## Skills

| Area        | Expertise                                                                           |
| ----------- | ----------------------------------------------------------------------------------- |
| Systems     | Rust, C++, Swift; compilers, reverse engineering, FFI, Linux and macOS/iOS.         |
| Production  | TypeScript, Python, Go; PostgreSQL, Workers/D1, payments, CI/CD and operations.     |
| ML research | C++/MLX/LibTorch; training, inference, persistent memory and controlled evaluation. |

## Education

- Box Hill Institute, Certificate III in Information Technology, January 2024 - March 2026. Partially completed.
- Eltham High School, VCE, January 2024 - February 2026. Left before completion to build full time.
- PECAN CTF 2025: 15th nationally and 4th in division. Barbie CTF 2023 (Republic of Karelia): 12th place.

## Community Leadership & Volunteering

- Volunteer Technical Director & Board Member | November 2026–present — MYResearchGuide. Help lead a nonprofit community making free science research guidance accessible to Malaysian students. Manage the website and MYSSP technical operations; resolved a critical issue while on call during live Demo Day judging.
- Volunteer English Teacher | 2022–present — Teach Russian and other ESL speakers online.
- Community Outreach Volunteer | 2024–2025 — Spent several months starting conversations with members of the public, explaining the organization’s mission and answering questions in person.
- Open-Source Contributor — Contributed to projects including GPUI and Helium, alongside publishing Rust libraries with approximately 200k cumulative downloads (December 2026).

## Languages

Cantonese · English · Russian · Mandarin · Indonesian · Malay

## Interests

Photography · Phenomenology · Language learning · Wrestling
