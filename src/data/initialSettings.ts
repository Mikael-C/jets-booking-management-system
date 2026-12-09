import { AppSettings } from "@/types/aviation";

export const initialSettings: AppSettings = {
  // Company details printed on every document. Legal name and seat as decided (build pack §15 #6, §19 #1);
  // registry, VAT and contact details are entered in Settings → Company and documents. Nothing invented.
  company: {
    name: "Orbelo",
    legalEntity: "OrbAero GmbH",
    representativeName: "",
    address: "Linz, Austria",
    phone: "",
    phone24_7: "",
    email: "",
    vatNumber: "",
    additionalVatNumbers: [],
    courtOfJurisdiction: "",
    commercialRegistry: "",
    registrationNumber: "",
    vatExemptionClause: "",
    vatWording: ""
  },
  documents: {
    paymentTerms: "100 % on signature, and in all cases before departure",
    passengerDocsDeadlineHours: 48,
    checkInMinutes: 30,
    legalBaseUrl: "orbaero.com",
    signHost: "sign.orbaero.com"
  },
  pricing: {
    cardFeePercent: 3.5,
    cardSurchargeMode: false,
    defaultCurrency: "EUR"
  },
  marginTiers: [
    {
      id: "tier-1",
      label: "Under €10,000 (Tier 1)",
      minCost: 0,
      maxCost: 10000,
      marginPercent: 15
    },
    {
      id: "tier-2",
      label: "€10,000 – €35,000 (Tier 2)",
      minCost: 10000,
      maxCost: 35000,
      marginPercent: 10
    },
    {
      id: "tier-3",
      label: "Above €35,000 (Tier 3)",
      minCost: 35000,
      maxCost: null,
      marginPercent: 8
    }
  ],
  // Bank accounts are entered in Settings → Company and documents (none invented)
  bankAccounts: [
  ],
  termsVersions: [
    {
      id: "terms-v2-4",
      version: "v2.4",
      effectiveDate: "01.10.2026",
      title: "Standard Executive Charter Agreement Terms v2.4",
      summary: "Updated cancellation schedules, war risk clauses, de-icing policies, and passenger luggage liabilities.",
      fullText: "1. Scope of Agreement: Orbelo acts as charter broker on behalf of the Charterer. All flights are operated by fully licensed and AOC-holding air carriers.\n2. Payment Terms: 100% full payment is due immediately upon contract execution prior to flight dispatch.\n3. Cancellation Schedule: As outlined in Section 5.\n4. De-icing & Weather: De-icing procedures are billed at actual cost unless a pre-paid waiver option was selected.\n5. Governing Law: This contract shall be governed by and construed in accordance with the laws specified in the company profile.",
      isActive: true
    },
    {
      id: "terms-v2-3",
      version: "v2.3",
      effectiveDate: "01.01.2026",
      title: "Executive Charter Agreement Terms v2.3 (Superseded)",
      summary: "Archived prior terms version.",
      fullText: "Archived terms v2.3 content.",
      isActive: false
    }
  ],
  // C3 Cancellation Policy: 30, 50, 80 or 100 % of the total
  cancellationPolicy: [
    {
      id: "cancel-step-1",
      daysPriorMin: 14,
      daysPriorMax: null,
      feePercentage: 30,
      description: "More than 14 days before the first departure: 30 % of the total"
    },
    {
      id: "cancel-step-2",
      daysPriorMin: 7,
      daysPriorMax: 14,
      feePercentage: 50,
      description: "7 to 14 days before the first departure: 50 % of the total"
    },
    {
      id: "cancel-step-3",
      daysPriorMin: 3,
      daysPriorMax: 7,
      feePercentage: 80,
      description: "7 days to 72 hours before the first departure: 80 % of the total"
    },
    {
      id: "cancel-step-4",
      daysPriorMin: 0,
      daysPriorMax: 3,
      feePercentage: 100,
      description: "Less than 72 hours before the first departure, or no-show: 100 % of the total"
    }
  ],

  tokens: {
    freeTokensOnSignup: 3,
    bundles: [
      // $10 per token (R-069)
      { id: "bundle-5", tokens: 5, price: 50, currency: "USD" },
      { id: "bundle-15", tokens: 15, price: 150, currency: "USD", popular: true },
      { id: "bundle-30", tokens: 30, price: 300, currency: "USD" }
    ]
  },
  requestOverdueMinutes: 30,
  notifications: {
    emailAlerts: true,
    urgentTripHours: 72
  }
};
