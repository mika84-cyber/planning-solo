import { useEffect, useState, type CSSProperties } from "react";
import { returnsToMeal, useHelpTarget } from "./helpTargets";
import "./resourceFolderList.css";
import { changeUsefulContact, getUsefulContacts } from "./contactsApi";
import { ContactEditDialog } from "./ContactEditDialog";
import {
  countUsefulContacts,
  type PompidouContactSectionKey,
  type UsefulContact,
  type UsefulContactPhone,
  type UsefulContactsPayload,
  type UsefulRadioCode,
} from "./usefulContactsTypes";
import { matchesSearch } from "./searchMatching";
import "./usefulDocumentAdmin.css";
import { VISITOR_QR_LINKS, VisitorQrLinks } from "./VisitorQrLinks";

function formatPhone(number: string) {
  return number.replace(/\D/g, "").replace(/(\d{2})(?=\d)/g, "$1 ").trim();
}

function phoneHref(number: string) {
  const digits = number.replace(/\D/g, "");
  return digits.startsWith("0") ? `tel:+33${digits.slice(1)}` : `tel:${digits}`;
}

function smsHref(number: string) {
  return phoneHref(number).replace(/^tel:/, "sms:");
}

function isMobilePhone(number: string) {
  return /^(06|07)/.test(number.replace(/\D/g, ""));
}

/** Un portable propose le SMS, sauf s'il est marqué sans (allowSms: false). */
function offersSms(phone: UsefulContactPhone) {
  return isMobilePhone(phone.number) && phone.allowSms !== false;
}

function CopyContactButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const done = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    };
    const fallback = () => {
      try {
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        if (document.execCommand("copy")) done();
        area.remove();
      } catch {}
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).then(done).catch(fallback);
      return;
    }
    fallback();
  };
  return (
    <button
      type="button"
      className={`contact-copy-btn${copied ? " copied" : ""}`}
      onClick={copy}
      aria-label={copied ? "Copié" : label}
      title={copied ? "Copié" : "Copier"}
    >
      {copied ? (
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
      )}
    </button>
  );
}

export function mailComposeHref(email: string | string[]) {
  const recipients = Array.isArray(email) ? email.join(",") : email;
  return `mailto:${recipients}`;
}

function contactInitials(name: string) {
  return name
    .replace(/\s*\([^)]*\)\s*/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

const OTHER_CONTACTS_THEME = "Autres contacts";

/** Les contacts rangés par thème, dans l'ordre où les thèmes apparaissent ;
 *  ceux ajoutés depuis l'application, sans thème, viennent en dernier. */
export function contactThemes(contacts: UsefulContact[]) {
  const themes: { theme: string; contacts: UsefulContact[] }[] = [];
  for (const contact of contacts) {
    const theme = contact.theme || OTHER_CONTACTS_THEME;
    let group = themes.find((item) => item.theme === theme);
    if (!group) {
      group = { theme, contacts: [] };
      themes.push(group);
    }
    group.contacts.push(contact);
  }
  return [
    ...themes.filter((group) => group.theme !== OTHER_CONTACTS_THEME),
    ...themes.filter((group) => group.theme === OTHER_CONTACTS_THEME),
  ];
}

/** La couleur (classe) et le signe de chaque thème de l'annuaire GP-RMN. */
const CONTACT_THEME_STYLES: Record<string, { slug: string; icon: string }> = {
  Urgences: { slug: "urgences", icon: "!" },
  Encadrement: { slug: "encadrement", icon: "★" },
  Hall: { slug: "hall", icon: "H" },
  Rotonde: { slug: "rotonde", icon: "R" },
  Visiteurs: { slug: "visiteurs", icon: "✉" },
};

/** « Billetterie Rotonde milieu », sous l'intitulé « Rotonde », se lit
 *  « Billetterie milieu » : le thème est déjà dit au-dessus. Les liens
 *  d'appel et la recherche gardent le nom entier. */
export function nameWithinTheme(name: string, theme: string) {
  // Les thèmes sont des mots simples (Hall, Rotonde) : rien à échapper.
  return name.replace(new RegExp(`\\s+${theme}(?=\\s|$)`, "i"), "").trim() || name;
}

/** Un nom long coupé en deux moitiés les plus égales possible, entre deux
 *  mots (« Responsables accueil » / « et caisses »). `tail` compte ce qui
 *  suit la seconde moitié sur sa ligne, la pastille du canal radio. Chaque
 *  moitié reste entière : le nom tient sur deux lignes au plus, quelle que
 *  soit la police ou sa taille. Un seul mot : rien à couper. */
export function nameHalves(name: string, tail = 0): [string, string] | null {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const width = (cut: number) => Math.max(words.slice(0, cut).join(" ").length, words.slice(cut).join(" ").length + tail);
  let best = 1;
  for (let cut = 2; cut < words.length; cut += 1) if (width(cut) < width(best)) best = cut;
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Annuaire GP-RMN : un panneau par thème, à sa couleur, et une ligne par
 *  contact — le nom et son canal radio, la précision dessous, les numéros à
 *  droite (un toucher appelle ; un portable propose aussi le SMS). */
export function ContactThemePanels({ contacts, isAdmin, onEdit }: { contacts: UsefulContact[]; isAdmin: boolean; onEdit: (contact: UsefulContact) => void }) {
  return (
    <div className="contact-theme-panels">
      {contactThemes(contacts).map(({ theme, contacts: themed }, index) => {
        const style = CONTACT_THEME_STYLES[theme] ?? { slug: "autres", icon: "•" };
        const headingId = `gprmn-theme-${index}`;
        return (
          <section key={theme} className={`contact-theme-panel contact-theme-${style.slug}`} aria-labelledby={headingId}>
            <header className="contact-theme-head">
              <span aria-hidden="true">{style.icon}</span>
              <h3 id={headingId}>{theme}</h3>
              <small>{themed.length}<span className="visually-hidden"> contact{themed.length > 1 ? "s" : ""}</span></small>
            </header>
            <ul className="contact-theme-rows">
              {themed.map((contact) => {
                const name = nameWithinTheme(contact.name, theme);
                // Un nom long, pastille du canal comprise, garde sa ligne entière
                // et se coupe en deux moitiés qui ne se coupent pas elles-mêmes ;
                // la pastille fait corps avec la seconde.
                const long = name.length + (contact.radioChannel ? 9 : 0) > 26;
                const halves = long ? nameHalves(name, contact.radioChannel ? 9 : 0) : null;
                const radio = contact.radioChannel ? <em className="useful-contact-radio"><span className="visually-hidden">radio, </span>Canal {contact.radioChannel}</em> : null;
                return (
                <li key={contact.id || contact.name} className={`contact-theme-row${long ? " contact-theme-row-long" : ""}`}>
                  <span className="contact-theme-who">
                    <span className="useful-contact-title">
                      {halves ? (
                        <strong><span className="contact-name-half">{halves[0]}</span> <span className="contact-name-half">{halves[1]}{radio}</span></strong>
                      ) : <><strong>{name}</strong>{radio}</>}
                    </span>
                    {contact.context || contact.email ? <small>{contact.context || contact.email}</small> : null}
                  </span>
                  <span className="contact-theme-actions">
                    <span className="contact-theme-phones">
                      {contact.phones?.map((phone) => {
                        const mobile = isMobilePhone(phone.number);
                        const displayed = formatPhone(phone.number);
                        return (
                          <span key={phone.number} className="contact-theme-phone">
                            {phone.allowCall !== false ? (
                              <a className={`contact-theme-number${mobile ? " mobile" : ""}`} href={phoneHref(phone.number)} aria-label={`Appeler ${contact.name} au ${displayed}`}>
                                <span aria-hidden="true">☎</span>{displayed}
                              </a>
                            ) : <span className={`contact-theme-number${mobile ? " mobile" : ""}`}>{displayed}</span>}
                            {offersSms(phone) ? <a className="contact-theme-sms" href={smsHref(phone.number)} aria-label={`Envoyer un SMS à ${contact.name} au ${displayed}`}>SMS</a> : null}
                            <CopyContactButton value={displayed} label={`Copier le numéro de ${contact.name} (${displayed})`} />
                          </span>
                        );
                      })}
                      {contact.email ? (
                        <span className="contact-theme-phone">
                          <a className="contact-theme-number" href={mailComposeHref(contact.email)} aria-label={`Écrire à ${contact.name} avec l’application de messagerie`}>
                            <span aria-hidden="true">✉</span>Écrire
                          </a>
                          <CopyContactButton value={contact.email} label={`Copier l’adresse e-mail de ${contact.name}`} />
                        </span>
                      ) : null}
                    </span>
                    {isAdmin ? <button type="button" className="contact-theme-edit" aria-label={`Modifier ${contact.name}`} title="Modifier ce contact" onClick={() => onEdit(contact)}>✎</button> : null}
                  </span>
                </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ContactCards({ contacts, isAdmin, onEdit }: { contacts: UsefulContact[]; isAdmin: boolean; onEdit: (contact: UsefulContact) => void }) {
  return (
    <div className="useful-contact-list">
      {contacts.map((contact) => (
        <article
          className={`useful-contact-card${contact.singleLineLabel ? " useful-contact-card-single-line-label" : ""}${isAdmin ? " useful-contact-card-editable" : ""}`}
          key={contact.id || `${contact.context || "contact"}-${contact.name}`}
        >
          <div className="useful-contact-identity">
            <span aria-hidden="true">{contactInitials(contact.name)}</span>
            <span>
              <span className="useful-contact-title">
                <strong>{contact.name}</strong>
                {contact.radioChannel ? <em className="useful-contact-radio"><span className="visually-hidden">radio, </span>Canal {contact.radioChannel}</em> : null}
              </span>
              {contact.context ? <small>{contact.context}</small> : null}
            </span>
          </div>
          {/* Les mêmes barres que l'annuaire GP-RMN : l'adresse puis un numéro
              par ligne, que l'on touche pour écrire ou appeler ; le SMS à
              côté d'un portable. */}
          <div className="useful-contact-actions">
            {contact.email ? (
              <span className="contact-theme-phone">
                <a
                  href={mailComposeHref(contact.email)}
                  className="useful-contact-email contact-theme-number"
                  aria-label={`Écrire à ${contact.name} avec l’application de messagerie`}
                >
                  <span aria-hidden="true">✉</span>{contact.email}
                </a>
                <CopyContactButton value={contact.email} label={`Copier l’adresse e-mail de ${contact.name}`} />
              </span>
            ) : null}
            {contact.phones?.map((phone) => {
              const mobile = isMobilePhone(phone.number);
              const displayedNumber = formatPhone(phone.number);
              return (
                <span className={`useful-contact-phone contact-theme-phone${mobile ? " mobile" : " fixed"}`} key={`${contact.name}-${phone.number}`}>
                  {phone.allowCall !== false ? (
                    <a className="contact-theme-number" href={phoneHref(phone.number)} aria-label={`Appeler ${contact.name} au ${displayedNumber}`}>
                      <span aria-hidden="true">☎</span>{displayedNumber}
                    </a>
                  ) : <span className="contact-theme-number">{displayedNumber}</span>}
                  {offersSms(phone) ? <a className="contact-theme-sms" href={smsHref(phone.number)} aria-label={`Envoyer un SMS à ${contact.name} au ${displayedNumber}`}>SMS</a> : null}
                  <CopyContactButton value={displayedNumber} label={`Copier le numéro de ${contact.name} (${displayedNumber})`} />
                </span>
              );
            })}
          </div>
          <div className="useful-contact-card-tools" role="group" aria-label={`Actions pour ${contact.name}`}>
            {isAdmin ? <button type="button" className="contact-admin-edit" aria-label={`Modifier ${contact.name}`} title="Modifier ce contact" onClick={() => onEdit(contact)}>✎</button> : null}
          </div>
        </article>
      ))}
    </div>
  );
}

/** Les codes d'urgence à la radio : le code en rouge, puis ce qu'il
 *  annonce. */
function RadioCodeList({ codes }: { codes: UsefulRadioCode[] }) {
  return (
    <ul className="radio-code-list">
      {codes.map((item) => (
        <li key={item.code}><b>{item.code}</b><span>{item.meaning}</span></li>
      ))}
    </ul>
  );
}

type UsefulContactsSectionProps = {
  initialData?: UsefulContactsPayload;
  accountId?: string;
  isAdmin?: boolean;
  demoMode?: boolean;
  /** Reçoit le nombre de contacts des deux annuaires, à chaque fois qu'il
   *  change : la tuile « Contacts » l'annonce. */
  onContactCount?: (count: number) => void;
};

export function UsefulContactsSection({ initialData, isAdmin = false, demoMode = false, onContactCount }: UsefulContactsSectionProps) {
  const [directory, setDirectory] = useState<"pompidou" | "gprmn" | "visitors" | "radio" | null>(null);
  const [pompidouSection, setPompidouSection] = useState<PompidouContactSectionKey | null>(null);
  // Arrivé depuis Ma paie › Titres repas : la flèche ← y ramène.
  const [fromMeal, setFromMeal] = useState(false);
  // « Un code radio d'urgence » ouvre la sous-page ; « Un numéro » revient à
  // la liste des annuaires.
  useHelpTarget((target) => {
    if (target === "radio-codes") { setDirectory("radio"); setPompidouSection(null); return true; }
    // Depuis Ma paie › Titres repas : la rubrique Tickets restaurants.
    setFromMeal(target === "meal-contact");
    if (target === "meal-contact") { setDirectory("pompidou"); setPompidouSection("tickets"); return true; }
    if (target === "contacts") { setDirectory(null); setPompidouSection(null); }
    return false;
  });
  const [contacts, setContacts] = useState<UsefulContactsPayload | null>(initialData || null);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [editingContact, setEditingContact] = useState<UsefulContact | null>(null);
  const [addingContact, setAddingContact] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: loadAttempt est le déclencheur explicite du bouton Réessayer.
  useEffect(() => {
    if (initialData) return;
    let active = true;
    setLoadError("");
    void getUsefulContacts()
      .then((payload) => {
        if (active) setContacts(payload);
      })
      .catch((error: unknown) => {
        if (active)
          setLoadError(
            error instanceof Error
              ? error.message
              : "L’annuaire n’a pas pu être chargé.",
          );
      });
    return () => {
      active = false;
    };
  }, [initialData, loadAttempt]);

  // La tuile « Contacts » annonce ce nombre ; il suit un ajout ou un retrait.
  useEffect(() => { if (contacts) onContactCount?.(countUsefulContacts(contacts)); }, [contacts, onContactCount]);

  const activePompidouSection = contacts?.pompidou.find(
    (section) => section.key === pompidouSection,
  );
  const mutateContact = async (body: Record<string, unknown>) => {
    if (demoMode) {
      setContacts(current => {
        if (!current) return current;
        const next = structuredClone(current);
        if (body.action === "add") {
          const contact = { ...(body.contact as UsefulContact), id: `demo-${Date.now()}` };
          if (body.directory === "gprmn") next.gprmn.push(contact); else next.pompidou.find(section => section.key === body.section)?.contacts.push(contact);
        } else if (body.action === "update") {
          // En démonstration, la modification garde ce que la fenêtre ne
          // montre pas (précision, canal, thème) ; le serveur fait de même.
          const updated = (item: UsefulContact) => ({ ...item, ...(body.contact as UsefulContact) });
          next.pompidou.forEach(section => { section.contacts = section.contacts.map(item => item.id === body.id ? updated(item) : item); });
          next.gprmn = next.gprmn.map(item => item.id === body.id ? updated(item) : item);
        } else {
          next.pompidou.forEach(section => { section.contacts = section.contacts.filter(item => item.id !== body.id); });
          next.gprmn = next.gprmn.filter(item => item.id !== body.id);
        }
        return next;
      });
      return;
    }
    setContacts(await changeUsefulContact(body));
  };
  const adminDialog = (directoryName: "pompidou" | "gprmn", section?: PompidouContactSectionKey) => <>
    {isAdmin ? <button type="button" className="contact-admin-add" onClick={() => setAddingContact(true)}>＋ Ajouter un contact</button> : null}
    {isAdmin && (addingContact || editingContact) ? <ContactEditDialog mode={addingContact ? "add" : "edit"} contact={editingContact || undefined} onClose={() => { setAddingContact(false); setEditingContact(null); }} onSave={contact => mutateContact(addingContact ? { action: "add", directory: directoryName, section, contact } : { action: "update", id: editingContact?.id, contact })} onDelete={editingContact ? () => mutateContact({ action: "delete", id: editingContact.id }) : undefined} /> : null}
  </>;
  if (!contacts) {
    return (
      <section className="useful-contacts-screen" aria-labelledby="useful-contacts-title">
        <div className="native-screen-heading">
          <span className="step-label">Annuaire sécurisé</span>
          <h2 id="useful-contacts-title">Contacts utiles</h2>
          <p>Les coordonnées sont chargées uniquement après votre connexion.</p>
        </div>
        {loadError ? (
          <div className="useful-contact-load-state error" role="alert">
            <strong>Impossible de charger les contacts</strong>
            <p>{loadError}</p>
            <button type="button" onClick={() => setLoadAttempt((current) => current + 1)}>Réessayer</button>
          </div>
        ) : (
          <div className="useful-contact-load-state" role="status">
            <span aria-hidden="true">•••</span>
            <strong>Chargement de l’annuaire sécurisé…</strong>
          </div>
        )}
      </section>
    );
  }

  if (directory === "pompidou" && activePompidouSection) {
    return (
      <section className="useful-contacts-screen" aria-labelledby="contact-section-title">
        <header className="useful-contacts-subheader">
          <button
            className="section-back-hit-area"
            type="button"
            onClick={() => {
              // Comme le bouton Retour du téléphone : on revient d'où l'on vient.
              if (fromMeal && returnsToMeal()) { history.back(); return; }
              setFromMeal(false);
              setPompidouSection(null);
            }}
            aria-label={fromMeal ? "Revenir aux titres repas" : "Revenir aux contacts Pompidou"}
          ><span className="section-back-arrow" aria-hidden="true">←</span></button>
          <div><span className="step-label">Contacts Pompidou</span><h2 id="contact-section-title">{activePompidouSection.title}</h2></div>
        </header>
        {activePompidouSection.key === "ras" ? (
          <a
            className="useful-contact-group-email"
            href={mailComposeHref(activePompidouSection.contacts.flatMap((contact) => contact.email ? [contact.email] : []))}
            aria-label="Envoyer un e-mail à toute l’équipe des RAS"
          >
            <span aria-hidden="true">✉</span>
            <span><strong>Envoyer un e-mail à toute l’équipe des RAS</strong><small>{activePompidouSection.contacts.length} destinataires déjà renseignés</small></span>
          </a>
        ) : null}
        {adminDialog("pompidou", activePompidouSection.key)}
        <ContactCards contacts={activePompidouSection.contacts} isAdmin={isAdmin} onEdit={setEditingContact} />
      </section>
    );
  }

  if (directory === "pompidou") {
    return (
      <section className="useful-contacts-screen" aria-labelledby="pompidou-contacts-title">
        <header className="useful-contacts-subheader">
          <button className="section-back-hit-area" type="button" onClick={() => setDirectory(null)} aria-label="Revenir aux contacts utiles"><span className="section-back-arrow" aria-hidden="true">←</span></button>
          <div><span className="step-label">Contacts utiles</span><h2 id="pompidou-contacts-title">Contacts Pompidou</h2></div>
        </header>
        <div className="useful-contact-category-grid">
          {contacts.pompidou.map((section) => (
            <button type="button" key={section.key} onClick={() => setPompidouSection(section.key)}>
              <span><strong>{section.title}</strong><small>{section.contacts.length} contact{section.contacts.length > 1 ? "s" : ""}</small></span><i aria-hidden="true">›</i>
            </button>
          ))}
        </div>
      </section>
    );
  }

  // Pour les visiteurs : les QR codes de réclamation et d'objet perdu, à
  // ouvrir ou à faire flasher.
  if (directory === "visitors") {
    return (
      <section className="useful-contacts-screen" aria-labelledby="visitor-contacts-title">
        <header className="useful-contacts-subheader">
          <button className="section-back-hit-area" type="button" onClick={() => setDirectory(null)} aria-label="Revenir aux contacts utiles"><span className="section-back-arrow" aria-hidden="true">←</span></button>
          <div><span className="step-label">Contacts utiles</span><h2 id="visitor-contacts-title">Pour les visiteurs</h2></div>
        </header>
        <VisitorQrLinks />
      </section>
    );
  }

  // Codes radio : réservés aux comptes connectés, ils arrivent avec l'annuaire.
  if (directory === "radio" && contacts.radioCodes?.length) {
    return (
      <section className="useful-contacts-screen" aria-labelledby="radio-codes-title">
        <header className="useful-contacts-subheader">
          <button className="section-back-hit-area" type="button" onClick={() => setDirectory(null)} aria-label="Revenir aux contacts utiles"><span className="section-back-arrow" aria-hidden="true">←</span></button>
          <div><span className="step-label">Contacts utiles</span><h2 id="radio-codes-title">Codes urgences radio</h2></div>
        </header>
        <p className="radio-code-intro">À annoncer à la radio pour alerter sans inquiéter le public.</p>
        <RadioCodeList codes={contacts.radioCodes} />
      </section>
    );
  }

  if (directory === "gprmn") {
    return (
      <section className="useful-contacts-screen" aria-labelledby="gprmn-contacts-title">
        <header className="useful-contacts-subheader">
          <button className="section-back-hit-area" type="button" onClick={() => setDirectory(null)} aria-label="Revenir aux contacts utiles"><span className="section-back-arrow" aria-hidden="true">←</span></button>
          <div><span className="step-label">Contacts utiles</span><h2 id="gprmn-contacts-title">Contact GP‑RMN</h2></div>
        </header>
        {adminDialog("gprmn")}
        <ContactThemePanels contacts={contacts.gprmn} isAdmin={isAdmin} onEdit={setEditingContact} />
      </section>
    );
  }

  return (
    <section className="useful-contacts-screen useful-contacts-root" aria-labelledby="useful-contacts-title">
      <div className="native-screen-heading">
        <span className="step-label">Annuaire pratique</span>
        <h2 id="useful-contacts-title">Contacts utiles</h2>
      </div>
      <label className="resource-search-field"><span>Rechercher une personne ou un service</span><input type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Nom ou service" /></label>
      <div className="resource-folder-stack">
      {searchQuery.trim() && contacts.radioCodes?.some((item) => matchesSearch(`${item.code} ${item.meaning}`, searchQuery.trim())) ? (
        <RadioCodeList codes={contacts.radioCodes.filter((item) => matchesSearch(`${item.code} ${item.meaning}`, searchQuery.trim()))} />
      ) : null}
      {searchQuery.trim() ? (
        <ContactCards
          contacts={[...contacts.pompidou.flatMap((section) => section.contacts), ...contacts.gprmn]
            .filter((contact) => matchesSearch(`${contact.name} ${contact.context || ""} ${contact.radioChannel ? `canal ${contact.radioChannel}` : ""}`, searchQuery.trim()))}
          isAdmin={isAdmin}
          onEdit={setEditingContact}
        />
      ) : null}
      <div className="resource-folder-list">
          {([
            ["pompidou", "Contacts Pompidou", contacts?.pompidou.reduce((sum, section) => sum + section.contacts.length, 0), "RAS, RH, médical, informatique, titres repas", "#3a5f8f"],
            ["gprmn", "Contacts GP‑RMN", contacts?.gprmn.length, "Sûreté, sécurité, superviseurs, billetteries", "#2f7a52"],
            ["visitors", "Pour les visiteurs", VISITOR_QR_LINKS.length, "Réclamation et objet perdu, en QR code", "#a45f2d"],
            ...(contacts.radioCodes?.length ? [["radio", "Codes urgences radio", contacts.radioCodes.length, "Codes d’urgence à la radio", "#b3261e"] as const] : []),
          ] as const).map(([key, title, count, description, tone]) => (
            <button key={key} type="button" className={`resource-folder-row directory-${key}`} style={{ "--row-tone": tone } as CSSProperties} onClick={() => setDirectory(key)}>
              <span className="resource-folder-row-icon resource-folder-row-letter" aria-hidden="true">{key === "pompidou" ? "P" : key === "gprmn" ? "G" : key === "radio" ? "R" : "V"}</span>
              <span className="resource-folder-row-copy">
                <strong>{title}</strong>
                <small>{count ? `${count} ${key === "visitors" ? `QR code${count > 1 ? "s" : ""}` : key === "radio" ? `code${count > 1 ? "s" : ""} d’urgence` : `contact${count > 1 ? "s" : ""}`}` : description}</small>
              </span>
              <span className="resource-folder-row-go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6" /></svg></span>
            </button>
          ))}
      </div>
      </div>
    </section>
  );
}
