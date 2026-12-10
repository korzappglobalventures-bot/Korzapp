// Where a signed-in user who has no seller account can reach the Korza team.
//
// TODO([TBD]): the contact channel and its details are not decided (docs/PHASES.md section 15,
// decision log). Do not invent one. Until a value is set the "Contact Korza" action is not shown.
// When decided, set `href` (for example a mailto:, tel: or WhatsApp link) and nothing else changes.
export type SupportContact = { href: string };

export const SUPPORT_CONTACT: SupportContact | null = null;
