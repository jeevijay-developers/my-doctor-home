// Marketing/landing pages that target what doctors search for: the head term ("clinic management
// software"), tasks, specialties, cities and competitor comparisons. One data file feeds BOTH the
// crawler HTML (api/seo.ts, kind=market) and the React page (src/pages/MarketingPage.tsx), so they
// can never disagree.
//
// Content rules (enforced by marketingPages.test.ts): only claims that are true of Doctylia today
// (taken from the Features page), no rankings or superlatives, nothing negative or unverified about
// a competitor, no prices (they change: link to /pricing).
//
// NOTE: bundled by Vercel and by vite.config.ts - keep this file import-free.

export interface MarketingSection {
  h2: string;
  paragraphs?: string[];
  bullets?: string[];
}

export type MarketingGroup = "head" | "solution" | "specialty" | "city" | "compare" | "hub";

export interface MarketingPage {
  path: string;
  group: MarketingGroup;
  title: string;
  description: string;
  h1: string;
  /** The direct answer, shown first (good for featured snippets and AI answers). */
  lead: string;
  sections: MarketingSection[];
  /** Visible question-and-answer content (answer engines quote these). Plain text, no FAQPage markup. */
  faq?: Array<{ q: string; a: string }>;
  /** Paths of related pages, shown as links. */
  related: string[];
  /** Short label used when this page is listed on the hub. */
  label: string;
  /** Show the "other products' trademarks" note. */
  comparison?: boolean;
}

export const MARKETING_UPDATED = "2026-12-04";
export const MARKETING_UPDATED_LABEL = "4 December 2026";

const FREE_TRIAL = "Start with a 7-day free trial, no credit card needed. See current plans on the pricing page.";

const common = {
  trial: { h2: "Try it free", paragraphs: [FREE_TRIAL] } as MarketingSection,
};

// ---------------------------------------------------------------- head terms and solutions
const HEAD_PAGES: MarketingPage[] = [
  {
    path: "/clinic-management-software",
    group: "head",
    label: "Clinic management software",
    title: "Clinic Management Software for Doctors in India",
    description:
      "Doctylia is clinic management software with online booking, live queue, GST billing, digital Rx and a doctor website. Try free for 7 days.",
    h1: "Clinic management software for doctors in India",
    lead:
      "Doctylia is clinic management software for doctors and clinics in India. It puts online appointment booking, a live patient queue, patient records, digital prescriptions, GST billing and your own doctor website in one login.",
    sections: [
      {
        h2: "What clinic management software should cover",
        bullets: [
          "Appointments and a live token queue, so the waiting room runs itself",
          "Patient records and digital prescriptions you can find in seconds",
          "Billing and GST invoices that match what was collected",
          "Reminders that reduce missed appointments",
          "A website where new patients can find you and book",
        ],
      },
      {
        h2: "What you get with Doctylia",
        bullets: [
          "Branded clinic website with online booking, available to patients 24/7",
          "Automated WhatsApp booking confirmations, plus 24-hour and 2-hour reminders",
          "Live token queue so patients arrive close to their turn",
          "1-click GST invoices with a dynamic UPI QR code and WhatsApp dispatch",
          "Digital prescriptions with a database of 100,000+ Indian drug brands and generics",
          "Zero-app HD teleconsultation with prescription drafting during the call",
          "Staff and receptionist portals with role-based permissions",
          "Analytics for revenue, return rate and peak OPD hours",
        ],
      },
      {
        h2: "Who it is for",
        paragraphs: [
          "Independent doctors, small clinics and multi-doctor clinics in any specialty, in any city or town in India.",
        ],
      },
      common.trial,
    ],
    faq: [
      { q: "What is clinic management software?", a: "Clinic management software is a system a clinic uses to run its day: online appointments, a patient queue, patient records and prescriptions, billing and reminders. Doctylia also adds a branded website for the doctor." },
      { q: "Is Doctylia available in my city?", a: "Yes. Doctylia is available to doctors in every city and town in India, and any clinic can sign up and go live the same way." },
      { q: "Does Doctylia support GST billing?", a: "Yes. It creates GST invoices in one click with a dynamic UPI QR code and the right HSN/SAC classification, and can send them to the patient on WhatsApp." },
      { q: "Can patients book appointments online?", a: "Yes. Patients book on your clinic website at any hour. The slot is locked automatically and the patient gets a WhatsApp confirmation and reminders." },
      { q: "Can I try Doctylia before paying?", a: "Yes. Every new clinic can start with a 7-day free trial, no credit card needed. Current plans are on the pricing page." },
    ],
    related: [
      "/doctor-website",
      "/solutions/appointment-booking-software-for-doctors",
      "/solutions/gst-billing-software-for-clinics",
      "/solutions/digital-prescription-software",
      "/compare/practo-ray",
      "/solutions",
    ],
  },
  {
    path: "/doctor-website",
    group: "head",
    label: "Doctor website builder",
    title: "Doctor Website Builder with Online Booking",
    description:
      "Get your own doctor website with online booking, clinic timings, services and reviews. No coding, live fast. Start a 7-day free trial.",
    h1: "A website for your clinic, with online booking built in",
    lead:
      "Doctylia gives every doctor a branded website at doctylia.com/dr/your-name, with online appointment booking, clinic timings, services, reviews and a health blog. You edit it from your dashboard without writing code.",
    sections: [
      {
        h2: "What is on your doctor website",
        bullets: [
          "Your bio, qualifications, medical council registration and photos",
          "Clinic address with a Google Maps link, timings and contact details",
          "Services with prices, and a booking form with live slot locking",
          "Patient reviews and an optional health blog under your byline",
          "Your own SEO title and description, so you control how you appear in search",
        ],
      },
      {
        h2: "Be found by patients nearby",
        paragraphs: [
          "Add your area, pincode and Google Maps link in settings. Your page also appears in the Doctylia doctor directory by name, specialty and city, and your published articles can appear in the Health Articles hub.",
        ],
      },
      {
        h2: "Your website and your clinic software in one place",
        paragraphs: [
          "Bookings from your website land directly in your appointment list and live queue, with WhatsApp confirmations and reminders sent automatically.",
        ],
      },
      common.trial,
    ],
    faq: [
      { q: "How do I get a website for my clinic?", a: "Sign up for Doctylia and your page is created at doctylia.com/dr/your-name. You add your bio, services, timings and photos from your dashboard, with no coding." },
      { q: "Can patients book appointments on my website?", a: "Yes. The booking form is built in, with live slot locking, and bookings go straight into your appointment list and queue." },
      { q: "Will patients be able to find my clinic?", a: "Your page can appear in the Doctylia doctor directory by name, specialty and city. Add your area, pincode and Google Maps link, and you can set your own SEO title and description." },
      { q: "Do I need to write articles for my website?", a: "No, but you can. The AI blog writer drafts patient-education articles that you review and publish under your name." },
      { q: "Can I try it free?", a: "Yes. There is a 7-day free trial with no credit card needed." },
    ],
    related: [
      "/clinic-management-software",
      "/solutions/ai-blog-writer-for-doctors",
      "/solutions/appointment-booking-software-for-doctors",
      "/doctors",
      "/health-articles",
      "/solutions",
    ],
  },
];

const SOLUTION_PAGES: MarketingPage[] = [
  {
    path: "/solutions/appointment-booking-software-for-doctors",
    group: "solution",
    label: "Online appointment booking",
    title: "Online Appointment Booking Software for Doctors",
    description:
      "Let patients book your clinic online 24/7. Live slot locking, WhatsApp confirmations and reminders, and a live token queue. Try free for 7 days.",
    h1: "Online appointment booking software for doctors",
    lead:
      "With Doctylia, patients book a slot on your clinic website at any hour. The slot is locked instantly, the booking appears in your list, and WhatsApp confirmations and reminders go out automatically.",
    sections: [
      {
        h2: "How booking works",
        bullets: [
          "A patient opens your doctor website and picks a date and time",
          "The slot is locked automatically, so two patients cannot take the same one",
          "The patient gets a WhatsApp confirmation with clinic directions",
          "Reminders go out 24 hours and 2 hours before, with 1-tap reschedule",
          "On the day, the booking joins your live token queue",
        ],
      },
      {
        h2: "Works for single doctors and clinics with several doctors",
        paragraphs: [
          "Each doctor has their own hours and slots, and staff can book for patients who call or walk in.",
        ],
      },
      common.trial,
    ],
    related: ["/solutions/whatsapp-appointment-reminders-for-clinics", "/solutions/patient-queue-token-management", "/doctor-website", "/clinic-management-software"],
  },
  {
    path: "/solutions/whatsapp-appointment-reminders-for-clinics",
    group: "solution",
    label: "WhatsApp reminders",
    title: "WhatsApp Appointment Reminders for Clinics",
    description:
      "Send automatic WhatsApp booking confirmations and 24-hour and 2-hour reminders with 1-tap reschedule, and cut missed appointments.",
    h1: "WhatsApp appointment reminders for clinics",
    lead:
      "Doctylia sends WhatsApp messages for you: booking confirmation, a reminder 24 hours before, another 2 hours before, and follow-up prompts after the visit.",
    sections: [
      {
        h2: "What gets sent",
        bullets: [
          "Instant booking confirmation with Google Maps directions to your clinic",
          "24-hour and 2-hour reminders, with 1-tap reschedule",
          "Queue alerts, so patients arrive about 10 minutes before their turn",
          "Post-visit care advisories and scheduled follow-up review prompts",
          "Prescription and invoice delivery as a WhatsApp PDF",
        ],
      },
      {
        h2: "You stay in control",
        paragraphs: [
          "Messages are triggered by real events in your appointment list, not sent in bulk, and every message is logged.",
        ],
      },
      common.trial,
    ],
    related: ["/solutions/appointment-booking-software-for-doctors", "/solutions/patient-queue-token-management", "/clinic-management-software"],
  },
  {
    path: "/solutions/patient-queue-token-management",
    group: "solution",
    label: "Live queue and tokens",
    title: "Patient Queue and Token Management for Clinics",
    description:
      "Run your waiting room with a live token queue. Patients see their turn on their phone and arrive just before it. Try Doctylia free for 7 days.",
    h1: "Patient queue and token management for clinics",
    lead:
      "Doctylia gives each patient a queue number and keeps the order in the database, so staff call the next patient with one tap and patients can check their turn from their phone.",
    sections: [
      {
        h2: "How the live queue works",
        bullets: [
          "Queue numbers are assigned automatically per doctor per day",
          "Staff call next, skip, recall or mark a visit complete from one screen",
          "Urgent patients can be moved up with a recorded reason",
          "A public queue screen shows numbers only, never names, phones or complaints",
          "Patients get a WhatsApp alert when their turn is near",
        ],
      },
      common.trial,
    ],
    related: ["/solutions/appointment-booking-software-for-doctors", "/solutions/whatsapp-appointment-reminders-for-clinics", "/clinic-management-software"],
  },
  {
    path: "/solutions/gst-billing-software-for-clinics",
    group: "solution",
    label: "GST billing and invoices",
    title: "GST Billing Software for Clinics and Doctors",
    description:
      "Create GST invoices in one click with a dynamic UPI QR, HSN/SAC codes and WhatsApp dispatch, plus monthly GST reports for your accountant.",
    h1: "GST billing software for clinics and doctors",
    lead:
      "Doctylia creates a GST invoice when a visit is completed and paid. It includes a dynamic UPI QR code, the right HSN/SAC classification, and can be sent to the patient on WhatsApp as a PDF.",
    sections: [
      {
        h2: "What billing includes",
        bullets: [
          "1-click GST invoices, print-ready or sent over WhatsApp",
          "Dynamic UPI QR codes on the invoice for fast contactless payment",
          "Automatic HSN/SAC classification for consultations and diagnostic tests",
          "Ready-to-file monthly GST summary reports for your Chartered Accountant",
          "Payment mode recorded for each visit: cash, UPI, card or online",
          "Exportable CSV, Excel and PDF reports for accounting",
        ],
      },
      common.trial,
    ],
    related: ["/clinic-management-software", "/solutions/digital-prescription-software", "/pricing"],
  },
  {
    path: "/solutions/digital-prescription-software",
    group: "solution",
    label: "Digital prescriptions and records",
    title: "Digital Prescription Software and Patient Records",
    description:
      "Write prescriptions fast with a 100,000+ Indian drug database, track vitals and lab trends, and share a PDF on WhatsApp. Try free for 7 days.",
    h1: "Digital prescription software and patient records",
    lead:
      "Doctylia lets you write a prescription in a few taps, keep each patient's history in one place, and send the prescription to the patient on WhatsApp or print it on your letterhead.",
    sections: [
      {
        h2: "Prescriptions",
        bullets: [
          "Database of 100,000+ Indian drug brands and generics with dosage and frequency autofill",
          "1-click bundles for common acute illnesses such as fever, URI, gastritis and post-op care",
          "Your own prescription template: add fields such as a tooth chart or pain scale",
          "WhatsApp PDF delivery, or print on a clean A4 or thermal letterhead",
        ],
      },
      {
        h2: "Patient records",
        bullets: [
          "One record per patient with visits, documents and notes",
          "Track vitals, HbA1c, blood pressure, lipid profile and lab trends over time",
          "Role-based access: receptionists do not see private clinical notes",
        ],
      },
      common.trial,
    ],
    related: ["/clinic-management-software", "/solutions/gst-billing-software-for-clinics", "/solutions/teleconsultation-software-for-doctors"],
  },
  {
    path: "/solutions/teleconsultation-software-for-doctors",
    group: "solution",
    label: "Online consultation",
    title: "Teleconsultation Software for Doctors in India",
    description:
      "See patients by HD video with no app to install. Draft the prescription during the call and collect payment before the link opens.",
    h1: "Teleconsultation software for doctors",
    lead:
      "Doctylia lets patients join a secure video consultation from a link, with no app to install. You can write the prescription during the call, and payment is collected before the link becomes active.",
    sections: [
      {
        h2: "What you get",
        bullets: [
          "Secure WebRTC video and audio, with end-to-end encryption",
          "Prescription drafting on the same screen during the call",
          "Screen sharing to review scans, X-rays and reports",
          "Payment collected before the consultation link activates",
          "The visit lands in the same patient record and invoice list as clinic visits",
        ],
      },
      common.trial,
    ],
    related: ["/solutions/digital-prescription-software", "/solutions/appointment-booking-software-for-doctors", "/clinic-management-software"],
  },
  {
    path: "/solutions/ai-blog-writer-for-doctors",
    group: "solution",
    label: "AI blog writer",
    title: "AI Blog Writer for Doctors and Clinics",
    description:
      "Write patient education articles with AI, in English, Hindi and more, and publish them on your clinic website under your name.",
    h1: "AI blog writer for doctors and clinics",
    lead:
      "Doctylia's AI blog writer drafts patient-education articles for you to review and publish on your clinic website under your byline, which helps patients and search engines find your practice.",
    sections: [
      {
        h2: "How it helps",
        bullets: [
          "Drafts seasonal health advisories and explanations of common conditions",
          "You review and edit before anything is published",
          "Translate an explanation into Hindi, Tamil, Telugu or English",
          "Published articles appear on your website and in the Health Articles hub",
          "Articles carry a clear note that AI helped draft them",
        ],
      },
      common.trial,
    ],
    related: ["/doctor-website", "/health-articles", "/clinic-management-software"],
  },
  {
    path: "/solutions/clinic-staff-roles-and-permissions",
    group: "solution",
    label: "Staff roles and permissions",
    title: "Clinic Staff Roles and Permissions Software",
    description:
      "Give receptionists access to intake, tokens and billing only, while clinical notes stay with doctors. Supports multi-doctor clinics.",
    h1: "Staff roles and permissions for clinics",
    lead:
      "Doctylia lets you create logins for receptionists and other staff and choose exactly what each person can see and do, while private clinical notes stay with the doctors.",
    sections: [
      {
        h2: "What you can control",
        bullets: [
          "Receptionist access limited to patient intake, tokens and billing",
          "Clinical notes, records and diagnoses visible only to doctors",
          "Separate doctor logins for clinics with several doctors, each with their own schedule",
          "A day-end cash register and payment reconciliation",
        ],
      },
      common.trial,
    ],
    related: ["/clinic-management-software", "/solutions/gst-billing-software-for-clinics", "/solutions"],
  },
  {
    path: "/solutions/clinic-analytics-dashboard",
    group: "solution",
    label: "Clinic analytics",
    title: "Clinic Analytics Dashboard for Doctors",
    description:
      "See revenue split, patient return rate and peak OPD hours in one dashboard, and export reports for your accountant.",
    h1: "Clinic analytics dashboard for doctors",
    lead:
      "Doctylia turns your daily appointments and billing into a dashboard of revenue, returning patients and busy hours, so you can plan staff and timings from real numbers.",
    sections: [
      {
        h2: "What you can see",
        bullets: [
          "Real-time revenue split across consultation, pharmacy and procedures",
          "Patient return rate and follow-up adherence for chronic care",
          "Peak OPD hours, to plan staff shifts and consultation timings",
          "Exports to CSV, Excel and PDF for accounting and audits",
        ],
      },
      common.trial,
    ],
    related: ["/clinic-management-software", "/solutions/gst-billing-software-for-clinics", "/solutions"],
  },
];

// ---------------------------------------------------------------- specialties
interface Specialty {
  slug: string;
  /** Plural, as used in titles: "Clinic Software for {plural}". */
  plural: string;
  /** Singular, lower case, used in sentences. */
  singular: string;
  /** Two to three needs that map to features Doctylia really has. */
  needs: string[];
}

const SPECIALTIES: Specialty[] = [
  { slug: "general-physicians", plural: "General Physicians", singular: "general physician", needs: [
    "Handle a busy OPD with a live token queue and quick 1-click bundles for fever, URI and gastritis",
    "Bring repeat patients back with WhatsApp follow-up prompts and regular checkup alerts",
    "Keep every patient's history, vitals and lab trends in one record" ] },
  { slug: "cardiologists", plural: "Cardiologists", singular: "cardiologist", needs: [
    "Track blood pressure and lipid profile trends across visits",
    "Schedule follow-up review prompts for patients on long-term care",
    "Offer teleconsultation for routine follow-ups, with the prescription drafted during the call" ] },
  { slug: "dermatologists", plural: "Dermatologists", singular: "dermatologist", needs: [
    "List your services with prices on your website, so patients know what to expect",
    "See follow-up patients by video and share your screen to review reports and images",
    "Build a prescription template with the fields your practice uses" ] },
  { slug: "pediatricians", plural: "Pediatricians", singular: "pediatrician", needs: [
    "Send WhatsApp reminders to parents for appointments and follow-ups",
    "Use regular checkup alerts for recurring visits such as growth or vaccine checks",
    "Keep each child's visits, weight and notes together with the family's phone number" ] },
  { slug: "orthopedic-doctors", plural: "Orthopedic Doctors", singular: "orthopedic doctor", needs: [
    "Send post-operative care advisories and scheduled follow-up prompts",
    "Share your screen to review X-rays, MRI and other reports during a video visit",
    "Add a pain scale or other custom fields to your prescription template" ] },
  { slug: "gynecologists", plural: "Gynecologists", singular: "gynecologist", needs: [
    "Keep clinical notes private, with receptionists limited to intake and billing",
    "Schedule follow-up review prompts and reminders on WhatsApp",
    "Offer online consultation with payment collected before the call" ] },
  { slug: "ent-specialists", plural: "ENT Specialists", singular: "ENT specialist", needs: [
    "List procedures and consultation fees on your clinic website",
    "Run the waiting room with a live token queue",
    "Create a prescription template with the examination fields you use" ] },
  { slug: "ophthalmologists", plural: "Ophthalmologists", singular: "ophthalmologist", needs: [
    "Use regular checkup alerts to bring patients back for review",
    "Add custom fields to your prescription for the readings you record",
    "Send appointment and follow-up reminders on WhatsApp" ] },
  { slug: "neurologists", plural: "Neurologists", singular: "neurologist", needs: [
    "Follow a patient's history and trends across visits in one record",
    "Review reports by screen sharing during a video consultation",
    "Schedule follow-up prompts for long-term care" ] },
  { slug: "psychiatrists", plural: "Psychiatrists", singular: "psychiatrist", needs: [
    "Offer video consultations with no app to install, and payment before the link opens",
    "Keep clinical notes visible only to doctors, not reception staff",
    "Send appointment reminders so follow-up sessions are kept" ] },
  { slug: "dentists", plural: "Dentists", singular: "dentist", needs: [
    "Use a dental prescription template with a tooth chart (FDI numbering) and a pain scale",
    "Pre-fill histories and allergies from the patient's last prescription",
    "Bring patients back with regular checkup alerts and WhatsApp reminders" ] },
  { slug: "urologists", plural: "Urologists", singular: "urologist", needs: [
    "Keep a continuing record of each patient's visits, tests and notes",
    "Offer follow-up consultations by video, with payment collected first",
    "Protect sensitive notes with role-based access for staff" ] },
  { slug: "pulmonologists", plural: "Pulmonologists", singular: "pulmonologist", needs: [
    "Track vitals and test trends across visits for chronic conditions",
    "Send seasonal health advisories with the AI blog writer, reviewed by you",
    "Schedule follow-up prompts so patients return for review" ] },
  { slug: "gastroenterologists", plural: "Gastroenterologists", singular: "gastroenterologist", needs: [
    "Use 1-click bundles for common acute illnesses, and your own template for the rest",
    "Review reports with patients by screen sharing during video visits",
    "Keep records, prescriptions and invoices linked to the same patient" ] },
  { slug: "oncologists", plural: "Oncologists", singular: "oncologist", needs: [
    "Follow long-term patients with follow-up prompts and a continuing record",
    "Keep documents and reports attached to the patient's record",
    "Limit sensitive notes to doctors with role-based permissions" ] },
  { slug: "endocrinologists", plural: "Endocrinologists", singular: "endocrinologist", needs: [
    "Track HbA1c, blood pressure and lipid profile trends over time",
    "Measure patient return and follow-up adherence in the analytics dashboard",
    "Send follow-up review prompts on WhatsApp" ] },
  { slug: "nephrologists", plural: "Nephrologists", singular: "nephrologist", needs: [
    "Track lab and vitals trends across visits",
    "Schedule follow-up prompts for patients on long-term care",
    "Offer video follow-ups with the prescription drafted during the call" ] },
  { slug: "rheumatologists", plural: "Rheumatologists", singular: "rheumatologist", needs: [
    "Keep each patient's long-term history and documents in one record",
    "Add custom fields such as a pain scale to your prescription",
    "Send follow-up and appointment reminders on WhatsApp" ] },
  { slug: "surgeons", plural: "Surgeons", singular: "surgeon", needs: [
    "Send post-operative care advisories and follow-up review prompts",
    "Share your screen to review scans and reports with patients online",
    "Create GST invoices for consultations and procedures in one click" ] },
];

function specialtyPage(s: Specialty): MarketingPage {
  return {
    path: `/clinic-software-for/${s.slug}`,
    group: "specialty",
    label: s.plural,
    title: `Clinic Software for ${s.plural} | Doctylia`,
    description: `Clinic software for ${s.plural.toLowerCase()}: online booking, live queue, digital Rx, GST billing and your own website. Free 7-day trial.`,
    h1: `Clinic management software for ${s.plural.toLowerCase()}`,
    lead: `Doctylia is clinic management software for ${s.plural.toLowerCase()} in India. It gives you a branded website with online booking, a live patient queue, digital prescriptions, patient records and GST billing in one login.`,
    sections: [
      { h2: `What a ${s.singular} can do with Doctylia`, bullets: s.needs },
      {
        h2: "Everything else a clinic needs",
        bullets: [
          "Branded website with 24/7 online booking and slot locking",
          "WhatsApp confirmations and 24-hour and 2-hour reminders",
          "Digital prescriptions with a database of 100,000+ Indian drug brands",
          "1-click GST invoices with a dynamic UPI QR code",
          "Staff logins with role-based permissions",
        ],
      },
      common.trial,
    ],
    related: ["/clinic-management-software", "/doctor-website", "/solutions/digital-prescription-software", "/solutions"],
  };
}

// ---------------------------------------------------------------- cities
interface City { slug: string; name: string; state: string }

const CITIES: City[] = [
  { slug: "kota", name: "Kota", state: "Rajasthan" },
  { slug: "jaipur", name: "Jaipur", state: "Rajasthan" },
  { slug: "indore", name: "Indore", state: "Madhya Pradesh" },
  { slug: "bhopal", name: "Bhopal", state: "Madhya Pradesh" },
  { slug: "rewa", name: "Rewa", state: "Madhya Pradesh" },
  { slug: "jabalpur", name: "Jabalpur", state: "Madhya Pradesh" },
  { slug: "delhi", name: "Delhi", state: "Delhi" },
  { slug: "mumbai", name: "Mumbai", state: "Maharashtra" },
  { slug: "pune", name: "Pune", state: "Maharashtra" },
  { slug: "bengaluru", name: "Bengaluru", state: "Karnataka" },
  { slug: "hyderabad", name: "Hyderabad", state: "Telangana" },
  { slug: "chennai", name: "Chennai", state: "Tamil Nadu" },
  { slug: "kolkata", name: "Kolkata", state: "West Bengal" },
  { slug: "ahmedabad", name: "Ahmedabad", state: "Gujarat" },
  { slug: "lucknow", name: "Lucknow", state: "Uttar Pradesh" },
  { slug: "chandigarh", name: "Chandigarh", state: "Chandigarh" },
];

function cityPage(c: City): MarketingPage {
  return {
    path: `/doctor-website-in/${c.slug}`,
    group: "city",
    label: c.name,
    title: `Doctor Website and Clinic Software in ${c.name}`,
    description: `Doctors in ${c.name}: get your own clinic website with online booking, WhatsApp reminders, live queue and GST billing. Try free for 7 days.`,
    h1: `Doctor website and clinic software for clinics in ${c.name}`,
    lead: `Doctylia is available to doctors in ${c.name}, ${c.state} and across India. Your clinic gets its own website with online booking, plus the software to run appointments, the queue, prescriptions and billing.`,
    sections: [
      {
        h2: `Get found by patients in ${c.name}`,
        bullets: [
          `Set your city to ${c.name}, add your area and pincode, and paste your Google Maps link`,
          "Your page can appear in the Doctylia doctor directory by name, specialty and city",
          "Publish articles under your byline to show patients how you practise",
          "Your own SEO title and description control how your page appears in search",
        ],
      },
      {
        h2: "Run the clinic from one login",
        bullets: [
          "Online booking 24/7 with live slot locking",
          "WhatsApp confirmations and reminders for patients",
          "Live token queue, digital prescriptions and GST invoices",
          "Staff logins with role-based permissions",
        ],
      },
      { h2: "Works in every city and town", paragraphs: [`Doctylia is not limited to ${c.name}. Clinics in any city or town in India can sign up and go live the same way.`] },
      common.trial,
    ],
    related: ["/doctor-website", "/clinic-management-software", "/doctors", "/solutions"],
  };
}

// ---------------------------------------------------------------- competitor comparisons
interface Competitor { slug: string; name: string; what: string }

const COMPETITORS: Competitor[] = [
  { slug: "practo-ray", name: "Practo Ray", what: "Practo's practice management software for clinics" },
  { slug: "docpulse", name: "DocPulse", what: "clinic and hospital management software" },
  { slug: "healthplix", name: "HealthPlix", what: "an EMR and clinic software product for doctors" },
  { slug: "healthray", name: "Healthray", what: "clinic management software" },
  { slug: "eka-care", name: "Eka Care", what: "an EMR and health records product for doctors" },
];

function comparePage(c: Competitor): MarketingPage {
  return {
    path: `/compare/${c.slug}`,
    group: "compare",
    comparison: true,
    label: `Doctylia and ${c.name}`,
    title: `Doctylia vs ${c.name}: How to Choose`,
    description: `Comparing Doctylia and ${c.name} for your clinic? See what Doctylia includes and the questions to ask any clinic software vendor.`,
    h1: `Doctylia and ${c.name}: how to choose clinic software`,
    lead: `${c.name} is ${c.what}. Doctylia is clinic management software that also gives every doctor a branded website with online booking. This page lists what Doctylia includes and the questions worth asking any vendor before you decide.`,
    sections: [
      {
        h2: "What Doctylia includes",
        bullets: [
          "A branded doctor website with online booking, listed in the Doctylia doctor directory",
          "Appointments with a live token queue and WhatsApp confirmations and reminders",
          "Digital prescriptions, patient records and 1-click GST invoices with a UPI QR",
          "Zero-app HD teleconsultation, with the prescription drafted during the call",
          "Staff roles and permissions, and multi-doctor clinic support",
          "A 7-day free trial with no credit card",
        ],
      },
      {
        h2: "Questions to ask any clinic software vendor",
        bullets: [
          "Do patients get a website of their own for my clinic, and who owns the patient relationship?",
          "Can my receptionist and my doctors have different access to patient notes?",
          "What does it cost per month, and are there per-booking or per-message charges?",
          "How do reminders reach patients, and can they reschedule in one tap?",
          "How does GST billing work, and what reports can my accountant use?",
          "Can I try it with my own patients before paying?",
        ],
      },
      {
        h2: "The sensible way to decide",
        paragraphs: [
          `Try each product with a few real days of your clinic. You can start Doctylia with a 7-day free trial and compare it with ${c.name} on the questions above.`,
        ],
      },
    ],
    related: ["/clinic-management-software", "/doctor-website", "/pricing", "/solutions"],
  };
}

// ---------------------------------------------------------------- hub
const HUB: MarketingPage = {
  path: "/solutions",
  group: "hub",
  label: "All solutions",
  title: "Clinic Software Solutions for Doctors | Doctylia",
  description:
    "Explore Doctylia: clinic management software, doctor websites, online booking, WhatsApp reminders, GST billing and more for every specialty.",
  h1: "Doctylia solutions for doctors and clinics",
  lead:
    "Everything a clinic needs, from a website patients can book on to billing and records, in one login. Browse by what you want to do, your specialty, or your city.",
  sections: [],
  related: [],
};

// ---------------------------------------------------------------- registry
const ALL: MarketingPage[] = [
  ...HEAD_PAGES,
  ...SOLUTION_PAGES,
  ...SPECIALTIES.map(specialtyPage),
  ...CITIES.map(cityPage),
  ...COMPETITORS.map(comparePage),
  HUB,
];

const BY_PATH = new Map(ALL.map((p) => [p.path, p]));

export const MARKETING_PAGES: readonly MarketingPage[] = ALL;
export const MARKETING_PATHS: readonly string[] = ALL.map((p) => p.path);

export function getMarketingPage(path: string | null | undefined): MarketingPage | null {
  return path ? BY_PATH.get(path) ?? null : null;
}

export function marketingPagesInGroup(group: MarketingGroup): MarketingPage[] {
  return ALL.filter((p) => p.group === group);
}

export const MARKETING_GROUP_TITLES: Record<Exclude<MarketingGroup, "hub">, string> = {
  head: "Start here",
  solution: "By task",
  specialty: "By specialty",
  city: "By city",
  compare: "Comparing options",
};

export const COMPARISON_NOTE =
  "Product names and trademarks belong to their owners. Descriptions of other products are general, based on their public websites, and may change. Check each vendor for current details.";
