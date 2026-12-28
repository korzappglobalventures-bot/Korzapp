# Hindi glossary (seller, admin and customer screens)

One word per idea. The catalogue test (`packages/i18n/src/catalogues.test.ts`, "Hindi review rules") rejects the spelling variants listed in the right column.

| English | Hindi | Do not write |
|---|---|---|
| order | ऑर्डर | आदेश |
| seller | विक्रेता | सेलर |
| customer | ग्राहक | कस्टमर |
| product (customer screens) | उत्पाद | |
| product (seller and admin screens) | प्रोडक्ट | |
| items in an order or a cart | सामान | |
| category | श्रेणी | कैटेगरी |
| photo | फ़ोटो | फोटो |
| stock | स्टॉक | |
| price, MRP | कीमत, MRP | |
| payment | भुगतान | पेमेंट |
| payout | भुगतान (to the seller), पेआउट (admin) | |
| settlement request | भुगतान अनुरोध | |
| commission | कमीशन | |
| security deposit | सिक्योरिटी डिपॉज़िट | डिपॉजिट |
| refund | रिफ़ंड (the money), वापसी (giving back) | रिफंड |
| return | रिटर्न | |
| delivery | डिलीवरी | |
| delivery charge (the fee a shop adds for its own delivery) | डिलीवरी शुल्क (draft, not reviewed by a native speaker) | |
| pickup | पिकअप | |
| cancel, cancelled | रद्द | कैंसिल |
| approve, approved | मंज़ूर | |
| reject, rejected | अस्वीकार, अस्वीकृत | |
| notification | सूचना | नोटिफिकेशन, नोटिफ़िकेशन |
| address | पता | एड्रेस |
| shop / store | दुकान (customer screens), स्टोर (seller screens) | |
| code (OTP, pickup) | कोड | |

Rules:
- Placeholders such as `{amount}` are kept exactly and may move to where Hindi grammar wants them. Never build a sentence from pieces.
- Counts that can be 1: a word that reads right for one and many is written plainly ("{count} दिन", "{count} पंक्तियाँ"). Where the word itself changes, the catalogues use ICU plural syntax (`{count, plural, one {# उत्पाद} other {# उत्पाद}}`, about 70 messages, read by use-intl). Every plural needs an `other` branch, the same count variable as the English text and Hindi words in each branch (`packages/i18n/src/catalogues.test.ts`, "plural messages"). A reviewer edits only the words inside the branches, never `plural`, `one`, `other`, `#` or the braces. (An earlier version of this line said there was no ICU syntax; that was wrong.)
- English text never carries the danda (।). Hindi sentences end with ।
- Abbreviations that stay Latin: MRP, HSN, GST, UPI, NEFT, IMPS, RTGS, UTR, COD, KYC, OTP, PAN, CSV.
- A native Hindi speaker has not yet reviewed the wording of the seller, admin and finance screens (CLAUDE.md "Not built").

Drafts added 2026-12-15 for the admin catalog governance screens (not reviewed by a native speaker):

| English | Hindi (draft) |
|---|---|
| attribute (a field a category asks sellers for) | एट्रिब्यूट |
| wave (category rollout wave) | वेव |
| licence | लाइसेंस |
| slug (the web-address part of a category) | स्लग |
| proposal (a rate waiting for a second person) | प्रस्ताव |
| cess | सेस |
| restricted (category closed to new listings) | प्रतिबंधित |

Drafts added 2026-12-16 for the admin fees desk (not reviewed by a native speaker):

| English | Hindi (draft) |
|---|---|
| commission rate | कमीशन दर |
| price band | कीमत की सीमा |
| platform default | प्लैटफ़ॉर्म की डिफ़ॉल्ट दर |
| notice period | नोटिस की अवधि |
| scheduled | आगे के लिए तय |
