// The invitation message an admin sends to a new seller. It is text for the SELLER to read, so it does not follow the
// admin's screen language: it is always Hindi first, then English. It carries no secret: the seller proves the number by
// the OTP code the seller app sends to it. The Hindi is a draft for a native read (docs/hindi-review).

export function inviteMessage(name: string, link: string): string {
  const hiOpen = link
    ? `विक्रेता ऐप खोलें: ${link}\nअपने इसी मोबाइल नंबर से साइन इन करें`
    : "Korza विक्रेता ऐप खोलें और अपने इसी मोबाइल नंबर से साइन इन करें";
  const enOpen = link ? `Open ${link} and sign in` : "Open the Korza seller app and sign in";
  return [
    `नमस्ते! Korza पर "${name}" की दुकान का अकाउंट बन गया है।`,
    `${hiOpen} (SMS से कोड आएगा), फिर PAN, बैंक की जानकारी, दस्तावेज़ और सहमति खुद भरें।`,
    "",
    `Hello! A Korza seller account has been created for "${name}". ${enOpen} with this mobile number (you will get a code by SMS), then add your PAN, bank details, documents and consent yourself.`,
  ].join("\n");
}

/** A general invitation with the seller app's sign-up address (/onboarding), for a seller whose account does not exist yet. */
export function inviteLinkMessage(sellerAppUrl: string): string {
  const link = `${sellerAppUrl.replace(/\/+$/, "")}/onboarding`;
  return [
    `नमस्ते! Korza पर अपनी दुकान बनाइए: ${link}`,
    "अपने मोबाइल नंबर से साइन इन करें (SMS से कोड आएगा), फिर दुकान का नाम, PAN, बैंक की जानकारी और दस्तावेज़ भरकर आवेदन भेजें।",
    "",
    `Hello! Start your store on Korza: open ${link}, sign in with your mobile number (you will get a code by SMS), then add your store name, PAN, bank details and documents and send the application.`,
  ].join("\n");
}
