# Permissions

Republishing permissions required by source owners' copyright policies (ADR 0003, `docs/data-sources.md` §4).
**Since ADR 0024 (2026-12-08) the data is open to anyone again.** Permission was reported as given
verbally to Harith's professor, but no written copy can be obtained, so it is not relied on. The
two requests below (sent 2026-12-08) are what count: a written reply settles the question. Until
then: a refusal or conditions -> revert `f0eb0ed` (the account wall returns) and comply; no reply
-> one polite follow-up (ADR 0024, amendment).

## Tracker

| Owner | Needed for | Contact | Sent | Reply | Status |
|---|---|---|---|---|---|
| CDSCO | Reproduce NSQ / spurious alert data; link to CDSCO pages | `dci@nic.in` (listed on cdsco.gov.in) | 2026-12-08 | — (a verbal permission via Harith's professor was reported; no written copy obtainable) | 🟡 Data open (ADR 0024); written reply awaited |
| PMBI (Jan Aushadhi) | Reproduce product list and MRPs; link to janaushadhi.gov.in | `it@janaushadhi.gov.in` (website contact on janaushadhi.gov.in) | 2026-12-08 | — (a verbal permission via Harith's professor was reported; no written copy obtainable) | 🟡 Data open (ADR 0024); written reply awaited |
| NPPA | Not needed: reproduction allowed with prominent acknowledgement | — | — | — | ✅ Not required |

When a reply arrives, save it (PDF or `.eml`) outside the repo, note the date and the gist here, and update the status.

---

## Draft 1 — CDSCO

**To:** dci@nic.in
**Subject:** Request for permission to reproduce NSQ drug alert data with attribution (non-commercial public-interest project)

> Dear Sir/Madam,
>
> I am Harith M A, a student. I have built **DrugWatch India**, a free, non-commercial
> website that helps the public check whether a specific medicine batch appears in CDSCO's published
> Not of Standard Quality (NSQ) and spurious drug alerts. It is live at https://drugwatch-india.vercel.app.
>
> As your website's copyright policy requires permission before reproduction, I request permission to:
>
> 1. **Reproduce the fields of the NSQ / spurious alerts** published on cdsco.gov.in and
>    cdscoonline.gov.in (product name, batch number, manufacturing and expiry dates, manufacturer,
>    test result, reporting laboratory/state and alert month), accurately and without alteration.
> 2. **Link to the original alert pages and documents** on your websites, opening them in a new window
>    and never inside a frame.
>
> Every record on the site shows its batch number, the alert month, a link to the CDSCO source and the
> credit *"Source: Central Drugs Standard Control Organization (CDSCO)"*. Every page carries the note
> *"Not medical advice. Data from CDSCO public alerts."* The site states that each finding applies only to
> the specific batch tested, not to the product or manufacturer as a whole, and uses neutral wording.
>
> While this request is pending, the alert data is shown only to visitors who sign in with a confirmed email
> address. If you would prefer that I take it down until you have decided, please tell me and I will do so.
>
> The data is collected from your public pages once a month, at a low request rate (at least three seconds
> between requests). If you prefer another way to obtain it, such as a bulk download, I would be glad to use
> that instead.
>
> The project's source code is public at https://github.com/HARITH935/drugwatch-india. I would be happy to
> make any changes you require.
>
> Thank you for your time.
>
> Yours faithfully,
> Harith M A
> [phone and email: in the sent emails, kept out of this public repo]

---

## Draft 2 — PMBI (Jan Aushadhi)

**To:** it@janaushadhi.gov.in
**Subject:** Request for permission to reproduce the Jan Aushadhi product and MRP list with attribution (non-commercial project)

> Dear Sir/Madam,
>
> I am Harith M A, a student. I have built **DrugWatch India**, a free, non-commercial
> website that helps the public understand medicine quality and prices in India. It is live at
> https://drugwatch-india.vercel.app.
>
> One of its features shows, for a medicine named in CDSCO's drug alerts, the **Jan Aushadhi medicines with
> the same active ingredients and strength, with their MRP**, so that people can see what is available at
> Pradhan Mantri Bhartiya Janaushadhi Kendras.
>
> As your website's copyright and hyperlinking policies require prior permission, I request permission to:
>
> 1. **Reproduce the Product & MRP List** published on janaushadhi.gov.in (drug code, generic name,
>    unit size, MRP and group), accurately and without alteration.
> 2. **Link to janaushadhi.gov.in** pages, opening them in a new window and never inside a frame.
>
> Every price shown carries the credit *"Source: Pradhan Mantri Bhartiya Janaushadhi Pariyojana (PMBI)"*,
> the date it was collected and a link to your website, with a note that prices are for information only
> and that a doctor or pharmacist should be asked before changing any medicine.
>
> While this request is pending, the prices are shown only to visitors who sign in with a confirmed email
> address. If you would prefer that I take them down until you have decided, please tell me and I will do so.
>
> The list is collected from your public website once a month, at a low request rate. If you prefer another
> way to obtain it, such as a downloadable file, I would be glad to use that instead.
>
> The project's source code is public at https://github.com/HARITH935/drugwatch-india. I would be happy to
> make any changes you require.
>
> Thank you for your time.
>
> Yours faithfully,
> Harith M A
> [phone and email: in the sent emails, kept out of this public repo]
