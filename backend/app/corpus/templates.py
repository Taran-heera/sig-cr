"""Synthetic contracts used for the demo negotiations and the evaluation harness.

All organisations are fictional. The drafts are deliberately written from the counterparty's side so
that the customer-side playbook has real deviations to redline.
"""
from __future__ import annotations

import random

OUR_PARTY = "Kestrel Retail Private Limited"

COUNTERPARTIES = {
    "msa": ("Northwind Systems Ltd", "Vendor"),
    "dpa": ("Helix Analytics Ltd", "Processor"),
    "nda": ("Corvid Labs LLC", "Corvid"),
    "saas": ("Brightline Cloud Inc.", "Provider"),
    "sow": ("Meridian Consulting LLP", "Consultant"),
}

REQUIRED = {
    "msa": ["confidentiality", "liability", "data_protection", "governing_law", "termination"],
    "saas": ["confidentiality", "liability", "data_protection", "governing_law"],
    "dpa": ["data_protection", "liability", "governing_law"],
    "nda": ["confidentiality", "governing_law"],
    "sow": ["payment"],
}

TYPE_LABEL = {"msa": "Master Services Agreement", "dpa": "Data Processing Addendum", "nda": "Mutual NDA",
              "saas": "SaaS Subscription", "sow": "Statement of Work"}

MSA = """MASTER SERVICES AGREEMENT

This Master Services Agreement (the "Agreement") is entered into as of {eff} (the "Effective Date") by and between {us}, a company incorporated in India ("Customer"), and {them}, a company incorporated in England and Wales ("Vendor").

1. DEFINITIONS
1.1 "Services" means the managed cloud operations services described in each Statement of Work.
1.2 "Fees" means the charges payable by Customer for the Services as set out in Clause 3.

2. TERM AND RENEWAL
2.1 This Agreement commences on the Effective Date and continues for an initial term of thirty-six (36) months.
2.2 This Agreement renews automatically for successive periods of twelve (12) months unless either party gives notice of non-renewal at least thirty (30) days before the end of the then-current term.

3. FEES AND PAYMENT
3.1 Customer shall pay annual Fees of USD {fee:,} plus applicable tax of USD {tax:,}, for a total of USD {total:,} per contract year.
3.2 Vendor shall invoice the Fees annually in advance and Customer shall pay each undisputed invoice within fifteen (15) days of receipt.
3.3 Vendor may increase the Fees once per contract year by up to twelve percent (12%) on sixty (60) days' written notice.

4. SERVICE LEVELS
4.1 Vendor shall make the Services available at least 99.5% of each calendar month, excluding scheduled maintenance.
4.2 If availability falls below the commitment in Clause 4.1, Customer is entitled to a service credit of five percent (5%) of the monthly Fees.

5. CONFIDENTIALITY
5.1 Each party shall keep the other party's confidential information secret and use it only to perform this Agreement.
5.2 The confidentiality obligations in this Clause 5 survive for two (2) years after termination of this Agreement.

6. DATA PROTECTION
6.1 Vendor shall process personal data only on Customer's documented instructions.
6.2 Vendor shall notify Customer of a personal data breach within seven (7) days of becoming aware of it.

7. INDEMNITY
7.1 Customer shall indemnify Vendor against all losses arising from Customer's use of the Services.

8. LIMITATION OF LIABILITY
8.1 Each party's total aggregate liability under this Agreement is limited to the Fees paid in the three (3) months preceding the event giving rise to the claim.
8.2 Neither party is liable for indirect or consequential loss.

9. TERMINATION
9.1 Either party may terminate this Agreement for material breach that remains unremedied thirty (30) days after written notice.
9.2 Customer may terminate this Agreement for convenience on one hundred and eighty (180) days' written notice.

10. GOVERNING LAW
10.1 This Agreement is governed by the laws of England and Wales, and the courts of London have exclusive jurisdiction.

11. GENERAL
11.1 Neither party may assign this Agreement without the prior written consent of the other party.
11.2 Signed for and on behalf of {us} and {them} by their authorised signatories.
"""

DPA = """DATA PROCESSING ADDENDUM

This Data Processing Addendum (the "Addendum") is entered into as of {eff} (the "Effective Date") between {us} ("Controller") and {them} ("Processor").

1. SCOPE
1.1 This Addendum applies to personal data processed by Processor on behalf of Controller under the services agreement dated 2 February 2026.

2. PROCESSING
2.1 Processor shall process personal data only on Controller's documented instructions.
2.2 Processor may engage new sub-processors on ten (10) days' notice to Controller.

3. SECURITY
3.1 Processor shall implement appropriate technical and organisational measures, including encryption of personal data at rest and in transit.

4. BREACH NOTIFICATION
4.1 Processor shall notify Controller of a personal data breach within five (5) business days of becoming aware of it.

5. AUDIT
5.1 Controller may audit Processor's compliance once per year on thirty (30) days' notice.

6. LIABILITY
6.1 Processor's aggregate liability under this Addendum is limited to USD {cap:,}.

7. RETURN OF DATA
7.1 On termination, Processor shall return or delete personal data within ninety (90) days.

8. GOVERNING LAW
8.1 This Addendum is governed by the laws of the State of New York.
"""

NDA = """MUTUAL NON-DISCLOSURE AGREEMENT

This Mutual Non-Disclosure Agreement (the "Agreement") is made on {eff} between {us} ("Kestrel") and {them} ("Corvid").

1. PURPOSE
1.1 The parties wish to evaluate a potential collaboration on retail demand forecasting (the "Purpose").

2. CONFIDENTIAL INFORMATION
2.1 "Confidential Information" means all non-public information disclosed by one party to the other in connection with the Purpose.
2.2 Each party shall protect the other party's Confidential Information using at least reasonable care.

3. DURATION
3.1 This Agreement continues for one (1) year from the date above.
3.2 The confidentiality obligations in this Agreement survive for three (3) years after expiry.

4. RETURN OF INFORMATION
4.1 On request, the receiving party shall return or destroy Confidential Information within fifteen (15) days.

5. REMEDIES
5.1 Each party acknowledges that damages may not be an adequate remedy and that injunctive relief may be sought.

6. GOVERNING LAW
6.1 This Agreement is governed by the laws of India, and the courts at Chennai have exclusive jurisdiction.
"""

SAAS = """SAAS SUBSCRIPTION AGREEMENT

This SaaS Subscription Agreement (the "Agreement") is entered into as of {eff} (the "Effective Date") between {us} ("Customer") and {them} ("Provider").

1. SUBSCRIPTION
1.1 Provider grants Customer a non-exclusive right to use the Brightline Forecast platform for 250 named users.

2. FEES
2.1 Customer shall pay subscription fees of USD {fee:,} plus tax of USD {tax:,}, for a total of USD {total:,} per year.
2.2 Invoices are payable net 30.
2.3 Provider may increase the fees on each renewal by up to nine percent (9%).

3. AVAILABILITY
3.1 Provider shall maintain availability of at least 99.0% per calendar month.

4. DATA PROTECTION
4.1 Provider shall notify Customer of any personal data breach within forty-eight (48) hours.
4.2 Provider shall not transfer personal data outside India without Customer's prior written consent.

5. TERM AND RENEWAL
5.1 The initial term is twenty-four (24) months from the Effective Date.
5.2 The Agreement renews for twelve (12) months unless either party gives sixty (60) days' notice of non-renewal.

6. LIMITATION OF LIABILITY
6.1 Provider's aggregate liability is limited to the fees paid in the six (6) months before the claim.

7. CONFIDENTIALITY
7.1 Each party shall keep the other party's confidential information secret; this obligation survives for five (5) years.

8. GOVERNING LAW
8.1 This Agreement is governed by the laws of the State of California.

9. TERMINATION
9.1 Either party may terminate for material breach not cured within thirty (30) days of notice.
"""

SOW = """STATEMENT OF WORK NO. 4

This Statement of Work is entered into on {eff} between {us} ("Client") and {them} ("Consultant") under the master agreement dated 11 January 2026.

1. SERVICES
1.1 Consultant shall deliver a store-network optimisation study covering 42 retail locations.

2. MILESTONES
2.1 Milestone 1 (discovery report) is due on 30 June 2026.
2.2 Milestone 2 (final recommendations) is due on 15 August 2026.

3. FEES
3.1 Client shall pay a fixed fee of INR 42,00,000, payable in two instalments of INR 21,00,000 on acceptance of each milestone.
3.2 Invoices are payable within thirty (30) days of receipt.

4. ACCEPTANCE
4.1 Client has ten (10) business days to accept or reject each deliverable.

5. PERSONNEL
5.1 Consultant shall not replace the engagement lead without Client's prior written consent.
"""

TEMPLATES = {"msa": MSA, "dpa": DPA, "nda": NDA, "saas": SAAS, "sow": SOW}
DEFAULTS = {
    "msa": {"eff": "1 March 2026", "fee": 480000, "tax": 86400, "total": 566400},
    "dpa": {"eff": "15 April 2026", "cap": 50000},
    "nda": {"eff": "3 March 2026"},
    "saas": {"eff": "1 May 2026", "fee": 216000, "tax": 38880, "total": 254880},
    "sow": {"eff": "20 May 2026"},
}

ALT_VENDORS = ["Orchid Data Ltd", "Saltmarsh Software Inc.", "Tidewater Systems LLC", "Copperleaf Analytics Ltd",
               "Granite Peak Technologies Inc.", "Lumen Harbor Ltd", "Bluefin Services LLP", "Redwood Ledger Inc."]


def make(kind: str, them: str | None = None, **over) -> str:
    p = {**DEFAULTS[kind], **over}
    if "fee" in p and "tax" in p and "total" not in over:
        p["total"] = p["fee"] + p["tax"]
    return TEMPLATES[kind].format(us=OUR_PARTY, them=them or COUNTERPARTIES[kind][0], **p)


def random_contract(rng: random.Random) -> tuple[str, str]:
    kind = rng.choice(["msa", "saas", "dpa", "nda"])
    them = rng.choice(ALT_VENDORS)
    over: dict = {}
    if kind in ("msa", "saas"):
        fee = rng.randrange(120, 900) * 1000
        tax = round(fee * 0.18)
        over = {"fee": fee, "tax": tax, "total": fee + tax}
    if kind == "dpa":
        over = {"cap": rng.randrange(25, 250) * 1000}
    day = rng.randint(1, 28)
    month = rng.choice(["January", "February", "March", "April", "May", "June", "July"])
    over["eff"] = f"{day} {month} 2026"
    return kind, make(kind, them, **over)
