import type { ProductSpecs } from "@/db/schema/commerce";

export interface SeedUserSpec {
  key: string;
  email: string;
  fullName: string;
  defaultRole: "customer" | "merchant";
}

export interface SeedVariantSpec {
  sku: string;
  title: string;
  optionValues: Record<string, string>;
  compatibilityGroup: string;
  priceCents: number;
  costCents: number;
  compareAtPriceCents?: number;
  weightGrams: number;
  stockOnHand: number;
  reorderPoint?: number;
}

export interface SeedProductSpec {
  merchantKey: "apexpulse" | "nordicthread";
  categorySlug: string;
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  brand: string;
  specs: ProductSpecs;
  returnWindowDays?: number;
  imageUrl: string;
  variants: SeedVariantSpec[];
  reviews: Array<{
    authorName: string;
    rating: number;
    title: string;
    body: string;
    sentimentTags: string[];
  }>;
}

export interface SeedKnowledgeDocSpec {
  merchantKey: "apexpulse" | "nordicthread";
  productSlug: string | null;
  sourceType:
    | "manual"
    | "faq"
    | "troubleshooting"
    | "product_description"
    | "review_digest"
    | "return_policy";
  slug: string;
  title: string;
  content: string;
  chunks: Array<{ heading: string; content: string }>;
}

export const DEMO_USERS: SeedUserSpec[] = [
  {
    key: "apex_merchant",
    email: "merchant@apexpulse.demo",
    fullName: "Jordan Vance (ApexPulse Ops)",
    defaultRole: "merchant",
  },
  {
    key: "nordic_merchant",
    email: "merchant@nordicthread.demo",
    fullName: "Freja Lindqvist (NordicThread Ops)",
    defaultRole: "merchant",
  },
  {
    key: "alex_customer",
    email: "alex.customer@retainos.demo",
    fullName: "Alex Rivera",
    defaultRole: "customer",
  },
  {
    key: "maya_customer",
    email: "maya.customer@retainos.demo",
    fullName: "Maya Chen",
    defaultRole: "customer",
  },
  {
    key: "liam_nordic",
    email: "liam.nordic@retainos.demo",
    fullName: "Liam Holm",
    defaultRole: "customer",
  },
];

export const SEED_MERCHANTS = [
  {
    key: "apexpulse" as const,
    slug: "apexpulse",
    name: "ApexPulse Gear",
    legalName: "ApexPulse Hardware Labs Inc.",
    supportEmail: "returns@apexpulse.demo",
    brandColor: "#0f766e",
    currency: "USD",
    tagline: "Precision desk hardware, audio, and GaN power — backed by instant guided resolution.",
  },
  {
    key: "nordicthread" as const,
    slug: "nordicthread",
    name: "NordicThread Studio",
    legalName: "NordicThread Apparel Co.",
    supportEmail: "care@nordicthread.demo",
    brandColor: "#1d4ed8",
    currency: "USD",
    tagline: "Functional merino apparel and weatherproof commuter carry.",
  },
];

export const SEED_CATEGORIES = [
  {
    merchantKey: "apexpulse" as const,
    slug: "audio-wearables",
    name: "Audio & Wearables",
    description: "Active noise cancelling earbuds, studio headphones, and acoustic pads.",
    sortOrder: 1,
  },
  {
    merchantKey: "apexpulse" as const,
    slug: "power-docks",
    name: "Power & Docks",
    description: "GaN chargers, Thunderbolt docks, cables, and wireless charging pads.",
    sortOrder: 2,
  },
  {
    merchantKey: "apexpulse" as const,
    slug: "desk-ergonomics",
    name: "Desk & Ergonomics",
    description: "Mechanical keyboards, monitor light bars, stands, and mounts.",
    sortOrder: 3,
  },
  {
    merchantKey: "apexpulse" as const,
    slug: "smart-accessories",
    name: "Smart Accessories",
    description: "Modular desk organization, precision sleeves, and streaming mounts.",
    sortOrder: 4,
  },
  {
    merchantKey: "nordicthread" as const,
    slug: "apparel",
    name: "Merino Apparel",
    description: "Breathable knitwear and layered technical outerwear.",
    sortOrder: 1,
  },
  {
    merchantKey: "nordicthread" as const,
    slug: "carry-goods",
    name: "Carry Goods",
    description: "Commuter backpacks and protective leather tech folios.",
    sortOrder: 2,
  },
];

export const SEED_PRODUCTS: SeedProductSpec[] = [
  {
    merchantKey: "apexpulse",
    categorySlug: "audio-wearables",
    slug: "pulsebuds-pro-anc",
    name: "PulseBuds Pro ANC Earbuds",
    shortDescription:
      "Hybrid 48dB active noise cancelling earbuds with multipoint Bluetooth 5.4 and Qi2 case.",
    description:
      "Engineered for hybrid work and travel, PulseBuds Pro delivers adaptive hybrid ANC, dual-driver acoustic clarity, and 36 hours total playback. Includes 4 silicone ear tip sizes and magnetic pogo charging contacts.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C / Qi2",
      compatibilityTags: ["bluetooth-5.4", "ios", "android", "windows", "macos"],
      warrantyMonths: 24,
      attributes: { batteryHours: 36, waterResistance: "IPX5" },
    },
    imageUrl: "/images/products/pulsebuds-pro.svg",
    variants: [
      {
        sku: "AP-BUDS-PRO-BLK",
        title: "Obsidian Matte",
        optionValues: { finish: "Obsidian Matte" },
        compatibilityGroup: "anc-earbuds",
        priceCents: 14900,
        costCents: 5200,
        compareAtPriceCents: 17900,
        weightGrams: 68,
        stockOnHand: 42,
      },
      {
        sku: "AP-BUDS-PRO-SLV",
        title: "Titanium Mist",
        optionValues: { finish: "Titanium Mist" },
        compatibilityGroup: "anc-earbuds",
        priceCents: 14900,
        costCents: 5200,
        weightGrams: 68,
        stockOnHand: 28,
      },
    ],
    reviews: [
      {
        authorName: "Elena M.",
        rating: 5,
        title: "Crystal calls once ear tip seal is fitted",
        body: "Swapping to the medium-large ear tips made ANC lock in dramatically better. Multipoint switches cleanly between MacBook and Pixel.",
        sentimentTags: ["great_anc", "tip_seal_matters"],
      },
      {
        authorName: "Devon K.",
        rating: 3,
        title: "Right earbud needed pogo pin wipe out of box",
        body: "Right bud didn't charge initially until I removed the thin protective film on the copper pins and ran the 10-second case reset.",
        sentimentTags: ["charging_contact_film", "reset_fixes_pairing"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "audio-wearables",
    slug: "pulsebuds-air-open",
    name: "PulseBuds Air Open-Fit Earbuds",
    shortDescription:
      "Featherweight open-ear acoustic earbuds for all-day comfort without ear-canal pressure.",
    description:
      "Designed for listeners who experience ear fatigue with in-ear silicone tips. Directional acoustic beam projection minimizes sound leakage while keeping situational awareness.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C",
      compatibilityTags: ["bluetooth-5.4", "open-ear", "fitness"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/pulsebuds-air.svg",
    variants: [
      {
        sku: "AP-BUDS-AIR-GRY",
        title: "Slate Graphite",
        optionValues: { finish: "Slate Graphite" },
        compatibilityGroup: "anc-earbuds",
        priceCents: 12900,
        costCents: 4400,
        weightGrams: 54,
        stockOnHand: 35,
      },
    ],
    reviews: [
      {
        authorName: "Priya S.",
        rating: 5,
        title: "Zero ear pressure during 6-hour workdays",
        body: "Exchanged from in-ear buds because of fit fatigue. These disappear on my ears.",
        sentimentTags: ["comfortable_fit"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "audio-wearables",
    slug: "soundstage-over-ear-anc",
    name: "SoundStage Studio ANC Headphones",
    shortDescription:
      "Over-ear spatial audio headphones with lossless USB-C DAC mode and plush memory-foam pads.",
    description:
      "Built for deep focus and studio editing, featuring 40mm beryllium-coated drivers, wired USB-C 24-bit audio, and replaceable magnetic ear cushions.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C / 3.5mm / Bluetooth 5.4",
      compatibilityTags: ["bluetooth-5.4", "usb-c-audio", "studio"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/soundstage-anc.svg",
    variants: [
      {
        sku: "AP-HP-STD-BLK",
        title: "Studio Charcoal",
        optionValues: { finish: "Studio Charcoal" },
        compatibilityGroup: "anc-earbuds",
        priceCents: 21900,
        costCents: 7900,
        weightGrams: 265,
        stockOnHand: 19,
      },
    ],
    reviews: [
      {
        authorName: "Marcus T.",
        rating: 5,
        title: "Huge upgrade in isolation and comfort",
        body: "Wired USB-C mode has zero latency for video timelines.",
        sentimentTags: ["studio_clarity"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "voltcore-65w-slim",
    name: "VoltCore 65W Slim GaN Charger",
    shortDescription:
      "Ultra-thin 2-port USB-C PD 3.0 travel charger ideal for ultrabooks, tablets, and phones.",
    description:
      "Pocketable 65W GaN adapter with foldable prongs. Best suited for 13-inch ultrabooks and tablets; workstation laptops requiring 100W–140W sustained power should pair with VoltCore 100W or 140W.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C PD 3.0",
      wattage: 65,
      compatibilityTags: ["ultrabook", "tablet", "phone", "usb-c-pd"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/voltcore-65w.svg",
    variants: [
      {
        sku: "AP-GAN-65-BLK",
        title: "65W Dual USB-C (Matte Black)",
        optionValues: { wattage: "65W", color: "Matte Black" },
        compatibilityGroup: "usb-c-power",
        priceCents: 4900,
        costCents: 1650,
        weightGrams: 112,
        stockOnHand: 64,
      },
    ],
    reviews: [
      {
        authorName: "Tariq N.",
        rating: 4,
        title: "Great for travel, underpowered for 16-inch MacBook Pro",
        body: "Works fine for iPad and MacBook Air, but my 16-inch workstation drained under load until I upgraded to the 140W model.",
        sentimentTags: ["wattage_mismatch_workstation"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "voltcore-100w-dual",
    name: "VoltCore 100W Dual-Port GaN Charger",
    shortDescription:
      "100W PD 3.1 power brick delivering full-speed single-port laptop charging plus 30W accessory split.",
    description:
      "Dynamic power allocation keeps 14-inch and 15-inch laptops at peak speed while simultaneously topping up phones or earbuds without thermal throttling.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C PD 3.1",
      wattage: 100,
      compatibilityTags: ["laptop", "macbook-pro-14", "usb-c-pd", "workstation"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/voltcore-100w.svg",
    variants: [
      {
        sku: "AP-GAN-100-BLK",
        title: "100W Dual USB-C (Matte Black)",
        optionValues: { wattage: "100W", color: "Matte Black" },
        compatibilityGroup: "usb-c-power",
        priceCents: 7900,
        costCents: 2500,
        weightGrams: 185,
        stockOnHand: 48,
      },
    ],
    reviews: [
      {
        authorName: "Hannah L.",
        rating: 5,
        title: "Solved my slow-charging alert immediately",
        body: "Swapped from the 65W charger and my laptop stopped throttling under Docker builds.",
        sentimentTags: ["fast_charging", "zero_throttling"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "voltcore-140w-pro",
    name: "VoltCore 140W PD 3.1 Workstation Charger",
    shortDescription:
      "Flagship 140W 3-port GaN charger supporting 28V/5A EPR fast charging for 16-inch laptops.",
    description:
      "Full Extended Power Range (EPR) 140W charger built for high-draw creator laptops, Thunderbolt docks, and multi-device desks. Includes 240W e-marked braided USB-C cable.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C PD 3.1 EPR",
      wattage: 140,
      compatibilityTags: ["macbook-pro-16", "workstation", "epr-140w", "usb-c-pd"],
      warrantyMonths: 36,
    },
    imageUrl: "/images/products/voltcore-140w.svg",
    variants: [
      {
        sku: "AP-GAN-140-BLK",
        title: "140W 3-Port (Obsidian)",
        optionValues: { wattage: "140W", color: "Obsidian" },
        compatibilityGroup: "usb-c-power",
        priceCents: 10900,
        costCents: 3300,
        compareAtPriceCents: 12900,
        weightGrams: 245,
        stockOnHand: 36,
      },
      {
        sku: "AP-GAN-140-WHT",
        title: "140W 3-Port (Frost White)",
        optionValues: { wattage: "140W", color: "Frost White" },
        compatibilityGroup: "usb-c-power",
        priceCents: 10900,
        costCents: 3300,
        weightGrams: 245,
        stockOnHand: 22,
      },
    ],
    reviews: [
      {
        authorName: "Owen R.",
        rating: 5,
        title: "Runs cool at full 140W EPR",
        body: "Finally a charger that charges my 16-inch workstation AND phone at full speed.",
        sentimentTags: ["workstation_ready", "runs_cool"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "thunderdock-mini-7",
    name: "ThunderDock Mini 7-in-1 Hub",
    shortDescription:
      "Compact USB-C travel hub with single 4K60 HDMI, 100W pass-through, SD 4.0, and Gigabit Ethernet.",
    description:
      "Pocket-sized anodized aluminum hub for single-monitor setups. Note: dual external displays on Apple Silicon require ThunderDock Pro.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C 10Gbps",
      compatibilityTags: ["single-display", "4k60", "travel-hub"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/thunderdock-mini.svg",
    variants: [
      {
        sku: "AP-DOCK-7-GRY",
        title: "Space Gray (7-in-1)",
        optionValues: { ports: "7-in-1" },
        compatibilityGroup: "thunderbolt-desk-hub",
        priceCents: 6900,
        costCents: 2100,
        weightGrams: 138,
        stockOnHand: 40,
      },
    ],
    reviews: [
      {
        authorName: "Chloe B.",
        rating: 4,
        title: "Solid single-screen hub",
        body: "Note that Mac users wanting two independent 4K screens need the Thunderbolt Pro dock.",
        sentimentTags: ["single_monitor_only"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "thunderdock-pro-12",
    name: "ThunderDock Pro 12-in-1 Dual-4K Dock",
    shortDescription:
      "40Gbps Thunderbolt 4 desktop dock driving dual 4K60 displays with 98W host charging.",
    description:
      "Single-cable workstation backbone featuring dual DisplayPort/HDMI 4K60 outputs, 2.5GbE Ethernet, UHS-II SD reader, and 98W continuous laptop power delivery.",
    brand: "ApexPulse",
    specs: {
      connectorType: "Thunderbolt 4 / USB4",
      wattage: 98,
      compatibilityTags: ["dual-4k", "thunderbolt-4", "macos", "windows"],
      warrantyMonths: 36,
    },
    imageUrl: "/images/products/thunderdock-pro.svg",
    variants: [
      {
        sku: "AP-DOCK-12-SLV",
        title: "Anodized Silver (12-in-1)",
        optionValues: { ports: "12-in-1" },
        compatibilityGroup: "thunderbolt-desk-hub",
        priceCents: 22900,
        costCents: 8400,
        weightGrams: 540,
        stockOnHand: 21,
      },
    ],
    reviews: [
      {
        authorName: "Nikhil V.",
        rating: 5,
        title: "Drives dual 4K monitors cleanly over one cable",
        body: "Replaced my mini hub with this and dual monitors worked immediately.",
        sentimentTags: ["dual_4k_verified"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "magcharge-qi2-pad",
    name: "MagCharge 3-in-1 Qi2 Travel Pad",
    shortDescription:
      "Foldable 15W Qi2 magnetic charger for phone, watch, and earbuds.",
    description:
      "Certified Qi2 magnetic alignment charges phones at 15W alongside dedicated watch and earbud pads. Folds flat for carry-on travel.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C / Qi2",
      wattage: 30,
      compatibilityTags: ["qi2", "magsafe", "travel"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/magcharge-pad.svg",
    variants: [
      {
        sku: "AP-MAG-3IN1",
        title: "Slate Vegan Leather",
        optionValues: { finish: "Slate" },
        compatibilityGroup: "qi2-charging",
        priceCents: 8900,
        costCents: 2800,
        weightGrams: 195,
        stockOnHand: 34,
      },
    ],
    reviews: [
      {
        authorName: "Sara W.",
        rating: 5,
        title: "Clean travel setup",
        body: "Requires a 30W+ USB-C power adapter for full 15W Qi2 speed.",
        sentimentTags: ["compact_travel"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "power-docks",
    slug: "linkshield-tb4-cable",
    name: "LinkShield 240W Thunderbolt 4 Cable (2m)",
    shortDescription:
      "Active braided 40Gbps Thunderbolt 4 / 240W EPR USB-C cable tested for 8K video.",
    description:
      "Eliminates flaky video drops and slow charging caused by uncertified USB-C cables. Supports 40Gbps data and 240W PD 3.1 EPR.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C Thunderbolt 4",
      wattage: 240,
      compatibilityTags: ["thunderbolt-4", "epr-240w", "usb-c-power"],
      warrantyMonths: 36,
    },
    imageUrl: "/images/products/linkshield-cable.svg",
    variants: [
      {
        sku: "AP-TB4-2M",
        title: "2m Braided Obsidian",
        optionValues: { length: "2m" },
        compatibilityGroup: "usb-c-power",
        priceCents: 3900,
        costCents: 1050,
        weightGrams: 75,
        stockOnHand: 95,
      },
    ],
    reviews: [
      {
        authorName: "Kenji A.",
        rating: 5,
        title: "Fixed monitor flicker instantly",
        body: "My dock flicker was a cheap cable issue; this 2m TB4 cable locked at 4K120.",
        sentimentTags: ["stable_signal"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "desk-ergonomics",
    slug: "keycraft-75-mechanical",
    name: "KeyCraft 75% Gasket Mechanical Keyboard",
    shortDescription:
      "Hot-swappable CNC aluminum 75% wireless keyboard with QMK/VIA firmware.",
    description:
      "Compact 84-key gasket-mounted keyboard with acoustic Poron dampening, PBT keycaps, and tri-mode wireless. Choose Tactile Brown for crisp feedback or Silent Linear Red for quiet offices.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C / 2.4GHz / Bluetooth",
      compatibilityTags: ["macos", "windows", "qmk-via", "compact-75"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/keycraft-75.svg",
    variants: [
      {
        sku: "AP-KEY75-TAC",
        title: "75% Tactile Brown Switches",
        optionValues: { layout: "75%", switch: "Tactile Brown" },
        compatibilityGroup: "desk-keyboards",
        priceCents: 15900,
        costCents: 5400,
        weightGrams: 980,
        stockOnHand: 27,
      },
      {
        sku: "AP-KEY75-LIN",
        title: "75% Silent Linear Switches",
        optionValues: { layout: "75%", switch: "Silent Linear" },
        compatibilityGroup: "desk-keyboards",
        priceCents: 15900,
        costCents: 5400,
        weightGrams: 980,
        stockOnHand: 31,
      },
    ],
    reviews: [
      {
        authorName: "Daniel P.",
        rating: 5,
        title: "Silent Linear switches are whisper quiet",
        body: "Exchanged the Tactile Brown version for Silent Linear for open-office calls and love the feel.",
        sentimentTags: ["quiet_switches", "solid_build"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "desk-ergonomics",
    slug: "keycraft-96-pro",
    name: "KeyCraft 96% Full-Numpad Mechanical Keyboard",
    shortDescription:
      "Full numpad productivity mechanical keyboard in a space-saving 96% CNC frame.",
    description:
      "Built for spreadsheet, finance, and engineering workflows that require a dedicated numeric keypad without sacrificing mouse space.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C / 2.4GHz / Bluetooth",
      compatibilityTags: ["macos", "windows", "numpad", "qmk-via"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/keycraft-96.svg",
    variants: [
      {
        sku: "AP-KEY96-TAC",
        title: "96% Tactile Switches (Numpad)",
        optionValues: { layout: "96%", switch: "Tactile Brown" },
        compatibilityGroup: "desk-keyboards",
        priceCents: 17900,
        costCents: 6100,
        weightGrams: 1180,
        stockOnHand: 23,
      },
    ],
    reviews: [
      {
        authorName: "Grace Y.",
        rating: 5,
        title: "Having the numpad back saved my workflow",
        body: "Swapped up from the 75% model because I missed the numpad.",
        sentimentTags: ["numpad_layout"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "desk-ergonomics",
    slug: "studiobeam-light-bar",
    name: "StudioBeam Flat-Panel Monitor Light Bar",
    shortDescription:
      "Asymmetric anti-glare LED task lamp with wireless rotary dimmer for flat monitors.",
    description:
      "Illuminates your desk at CRI 97+ without screen glare. Engineered for flat displays up to 3.5cm thick; curved 1000R monitors should use StudioBeam Curved Pro.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C",
      compatibilityTags: ["flat-monitor", "cri-97", "desk-lighting"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/studiobeam-flat.svg",
    variants: [
      {
        sku: "AP-LIGHT-BAR",
        title: "Flat Monitor Mount (Matte Black)",
        optionValues: { mount: "Flat Panel" },
        compatibilityGroup: "monitor-lighting",
        priceCents: 9900,
        costCents: 3100,
        weightGrams: 610,
        stockOnHand: 33,
      },
    ],
    reviews: [
      {
        authorName: "Lucas G.",
        rating: 4,
        title: "Great CRI lighting; clamp is flat-panel only",
        body: "Didn't grip my 1000R ultrawide well until I exchanged for the Curved Pro mount.",
        sentimentTags: ["flat_panel_clamp"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "desk-ergonomics",
    slug: "studiobeam-curved-pro",
    name: "StudioBeam Curved Ultrawide Light Bar Pro",
    shortDescription:
      "Wide-arc asymmetric light bar with articulated counterweight clamp for 1000R–1800R curved displays.",
    description:
      "Specifically weighted and angled to mount securely onto thick or steeply curved ultrawide gaming and productivity monitors without touching the display bezel.",
    brand: "ApexPulse",
    specs: {
      connectorType: "USB-C",
      compatibilityTags: ["curved-monitor", "ultrawide", "cri-97"],
      warrantyMonths: 24,
    },
    imageUrl: "/images/products/studiobeam-curved.svg",
    variants: [
      {
        sku: "AP-LIGHT-CURVED",
        title: "Curved / Ultrawide Mount (Graphite)",
        optionValues: { mount: "Curved 1000R+" },
        compatibilityGroup: "monitor-lighting",
        priceCents: 11900,
        costCents: 3800,
        weightGrams: 720,
        stockOnHand: 29,
      },
    ],
    reviews: [
      {
        authorName: "Victor H.",
        rating: 5,
        title: "Fits 38-inch curved ultrawide rock solid",
        body: "Zero bezel pressure and effortless wireless dial.",
        sentimentTags: ["curved_compatible"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "desk-ergonomics",
    slug: "ergolift-laptop-stand",
    name: "ErgoLift Precision Laptop Riser",
    shortDescription:
      "CNC aluminum vented laptop stand available in Standard (13–14\") and Heavy Pro (16\"+) editions.",
    description:
      "Elevates screens to eye level while maximizing airflow. Standard fits compact ultrabooks; Heavy Pro adds a wider base and reinforced hinge for 16-inch workstations.",
    brand: "ApexPulse",
    specs: {
      material: "6061 Anodized Aluminum",
      compatibilityTags: ["laptop-stand", "ergonomics"],
      warrantyMonths: 36,
    },
    imageUrl: "/images/products/ergolift-stand.svg",
    variants: [
      {
        sku: "AP-STAND-STD",
        title: "Standard (13–14 inch)",
        optionValues: { size: "Standard 13-14" },
        compatibilityGroup: "laptop-stands",
        priceCents: 5900,
        costCents: 1900,
        weightGrams: 640,
        stockOnHand: 44,
      },
      {
        sku: "AP-STAND-PRO",
        title: "Heavy Pro (15–17 inch)",
        optionValues: { size: "Heavy Pro 15-17" },
        compatibilityGroup: "laptop-stands",
        priceCents: 7900,
        costCents: 2400,
        weightGrams: 940,
        stockOnHand: 31,
      },
    ],
    reviews: [
      {
        authorName: "Nora J.",
        rating: 5,
        title: "Heavy Pro doesn't wobble when typing",
        body: "Worth upgrading to the Heavy Pro size for larger laptops.",
        sentimentTags: ["sturdy_hinge"],
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    categorySlug: "smart-accessories",
    slug: "acousticfoam-desk-pad",
    name: "AcousticWeave Felt & Leather Desk Mat",
    shortDescription:
      "Sound-absorbing merino felt desk pad with stitched perimeter and water-resistant backing.",
    description:
      "Softens keyboard acoustics and anchors your desk layout. Available in Compact (70×30cm) and XL Studio (90×40cm) sizes.",
    brand: "ApexPulse",
    specs: {
      material: "Merino Felt + Natural Cork Base",
      compatibilityTags: ["desk-mat", "acoustics"],
      warrantyMonths: 12,
    },
    imageUrl: "/images/products/desk-mat.svg",
    variants: [
      {
        sku: "AP-PAD-XL-OBS",
        title: "XL Studio (90 × 40 cm) — Charcoal",
        optionValues: { size: "XL 90x40cm", color: "Charcoal" },
        compatibilityGroup: "desk-mats",
        priceCents: 4500,
        costCents: 1350,
        weightGrams: 460,
        stockOnHand: 55,
      },
      {
        sku: "AP-PAD-SM-OBS",
        title: "Compact (70 × 30 cm) — Charcoal",
        optionValues: { size: "Compact 70x30cm", color: "Charcoal" },
        compatibilityGroup: "desk-mats",
        priceCents: 3500,
        costCents: 1100,
        weightGrams: 320,
        stockOnHand: 62,
      },
    ],
    reviews: [
      {
        authorName: "Sam D.",
        rating: 5,
        title: "Mutes hollow desk reverb nicely",
        body: "Picked the Compact size after the XL hung off my standing desk edge.",
        sentimentTags: ["size_choice"],
      },
    ],
  },
  {
    merchantKey: "nordicthread",
    categorySlug: "apparel",
    slug: "fjord-merino-crew",
    name: "Fjord 100% Merino Knit Crewneck",
    shortDescription:
      "Thermoregulating extra-fine 19.5-micron merino wool sweater in Nordic tailored fit.",
    description:
      "Lofty midweight merino knit designed for cool commutes and breathable indoor wear. Slim tailored silhouette; size up for relaxed layering.",
    brand: "NordicThread",
    specs: {
      material: "100% Extra-Fine Merino Wool",
      fitNotes: "Tailored Scandinavian cut",
      compatibilityTags: ["apparel", "merino"],
    },
    imageUrl: "/images/products/merino-crew.svg",
    variants: [
      {
        sku: "NT-KNIT-M",
        title: "Medium — Deep Fjord Navy",
        optionValues: { size: "M", color: "Fjord Navy" },
        compatibilityGroup: "nordic-knitwear",
        priceCents: 14500,
        costCents: 4900,
        weightGrams: 390,
        stockOnHand: 18,
      },
      {
        sku: "NT-KNIT-L",
        title: "Large — Deep Fjord Navy",
        optionValues: { size: "L", color: "Fjord Navy" },
        compatibilityGroup: "nordic-knitwear",
        priceCents: 14500,
        costCents: 4900,
        weightGrams: 420,
        stockOnHand: 22,
      },
    ],
    reviews: [
      {
        authorName: "Astrid K.",
        rating: 5,
        title: "Soft and warm without bulk",
        body: "Exchanged Medium for Large so I can layer over an oxford shirt.",
        sentimentTags: ["tailored_fit"],
      },
    ],
  },
  {
    merchantKey: "nordicthread",
    categorySlug: "carry-goods",
    slug: "bergen-commuter-pack",
    name: "Bergen Waxed Canvas Commuter Pack",
    shortDescription:
      "Weather-resistant dry-waxed canvas backpack with suspended 16-inch laptop vault.",
    description:
      "Minimalist architectural daypack with waterproof Aquaguard zips and breathable ergonomic shoulder harness.",
    brand: "NordicThread",
    specs: {
      material: "Halley Stevensons Waxed Canvas",
      compatibilityTags: ["backpack", "weatherproof"],
    },
    imageUrl: "/images/products/bergen-pack.svg",
    variants: [
      {
        sku: "NT-PACK-22L",
        title: "22L Daily — Charcoal Moss",
        optionValues: { capacity: "22L" },
        compatibilityGroup: "nordic-packs",
        priceCents: 18900,
        costCents: 6400,
        weightGrams: 920,
        stockOnHand: 16,
      },
      {
        sku: "NT-PACK-28L",
        title: "28L Weekender — Charcoal Moss",
        optionValues: { capacity: "28L" },
        compatibilityGroup: "nordic-packs",
        priceCents: 21500,
        costCents: 7100,
        weightGrams: 1080,
        stockOnHand: 14,
      },
    ],
    reviews: [
      {
        authorName: "Henrik B.",
        rating: 5,
        title: "Survived a Copenhagen downpour bone-dry",
        body: "28L easily swallows gym gear plus a 16-inch laptop.",
        sentimentTags: ["weatherproof"],
      },
    ],
  },
  {
    merchantKey: "nordicthread",
    categorySlug: "apparel",
    slug: "oslo-wool-overshirt",
    name: "Oslo Boiled Wool Overshirt",
    shortDescription:
      "Structured boiled wool chore jacket with hidden interior passport pocket.",
    description:
      "Wind-resistant boiled wool outer layer ideal for transitional seasons.",
    brand: "NordicThread",
    specs: {
      material: "Boiled Virgin Wool",
      compatibilityTags: ["outerwear"],
    },
    imageUrl: "/images/products/oslo-overshirt.svg",
    variants: [
      {
        sku: "NT-SHIRT-M",
        title: "Medium — Espresso Slate",
        optionValues: { size: "M" },
        compatibilityGroup: "nordic-knitwear",
        priceCents: 17500,
        costCents: 6100,
        weightGrams: 610,
        stockOnHand: 12,
      },
    ],
    reviews: [],
  },
  {
    merchantKey: "nordicthread",
    categorySlug: "carry-goods",
    slug: "vester-leather-folio",
    name: "Vester Vegetable-Tanned Laptop Folio",
    shortDescription:
      "Full-grain Scandinavian leather sleeve lined with merino felt for 14-inch laptops.",
    description:
      "Slim protective folio with magnetic flap closure and internal cable loop.",
    brand: "NordicThread",
    specs: {
      material: "Full-Grain Leather + Merino Felt",
      compatibilityTags: ["14-inch", "sleeve"],
    },
    imageUrl: "/images/products/vester-folio.svg",
    variants: [
      {
        sku: "NT-FOLIO-14",
        title: "14-inch — Cognac Tan",
        optionValues: { size: "14-inch" },
        compatibilityGroup: "nordic-packs",
        priceCents: 11500,
        costCents: 3800,
        weightGrams: 310,
        stockOnHand: 20,
      },
    ],
    reviews: [],
  },
];

export const SEED_KNOWLEDGE_DOCS: SeedKnowledgeDocSpec[] = [
  {
    merchantKey: "apexpulse",
    productSlug: "pulsebuds-pro-anc",
    sourceType: "troubleshooting",
    slug: "pulsebuds-pro-pairing-charging-troubleshooting",
    title: "PulseBuds Pro ANC — Charging, Power & Pairing Troubleshooting Guide",
    content:
      "Resolves cases where one or both PulseBuds Pro earbuds will not power on, fail to charge in the case, drop Bluetooth connection, or fail multipoint pairing. Covers protective contact film inspection, isopropyl pogo-pin cleaning, 10-second hardware factory reset, and silicone tip ANC seal calibration.",
    chunks: [
      {
        heading: "Step 1: Inspect protective film and clean copper pogo charging pins",
        content:
          "New or freshly unpacked PulseBuds Pro units ship with a thin transparent insulation film over the gold/copper charging pads on the bottom stem of each earbud. Remove any film, wipe the four gold pogo pins inside the case and on the bud stem with a dry microfiber cloth, and confirm the amber LED pulses when seated.",
      },
      {
        heading: "Step 2: Charge case via USB-C for 10 minutes and run 10-second lid reset",
        content:
          "If one earbud still does not turn on or pair, place both earbuds inside the charging case, plug in USB-C power for 10 minutes, keep the lid open, and press and hold the recessed pairing button on the inside hinge for 10 seconds until the LED flashes white three times. Forget 'PulseBuds Pro' in Bluetooth settings and re-pair.",
      },
      {
        heading: "Step 3: Fix uneven ANC, microphone muffling, or ear tip seal",
        content:
          "Weak noise cancellation or muffled transparency mode usually indicates an incomplete ear-tip acoustic seal or lint on the top ANC feedback vent. Gently brush the outer mesh and switch up one silicone ear-tip size (M or L included in tray) before running the fit check.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "voltcore-65w-slim",
    sourceType: "troubleshooting",
    slug: "voltcore-65w-power-negotiation-guide",
    title: "VoltCore 65W GaN — Slow Charging, Laptop Compatibility & Port Reset",
    content:
      "Diagnoses slow charging notifications, intermittent USB-C PD negotiation, or workstation power drain on VoltCore 65W Slim GaN Charger. Explains single-port vs dual-port wattage split (45W+20W) and when 100W or 140W EPR power is required for 15-inch and 16-inch laptops.",
    chunks: [
      {
        heading: "Step 1: Test single-port output without secondary cable plugged in",
        content:
          "When both USB-C ports are connected simultaneously, VoltCore 65W splits power to 45W (Port C1) + 20W (Port C2). Unplug the secondary cable—even an idle MagSafe or watch puck draws standby negotiation—and connect only your laptop to Port C1 for full 65W PD.",
      },
      {
        heading: "Step 2: Verify USB-C cable rating and reset PD controller",
        content:
          "Standard 60W/3A cables cap charging below workstation needs. Unplug the charger from the wall outlet for 30 seconds to discharge capacitors and reset the USB-C PD controller, then test with an e-marked 100W/240W USB-C cable.",
      },
      {
        heading: "Step 3: Check laptop wattage requirements (16-inch workstations)",
        content:
          "16-inch MacBook Pro, Dell XPS 15/16, and creator laptops draw 96W–140W under GPU/CPU load and will show 'Slow Charger' on a 65W brick. For full-speed charging, exchange to VoltCore 100W Dual or VoltCore 140W EPR.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "thunderdock-mini-7",
    sourceType: "troubleshooting",
    slug: "thunderdock-mini-display-compatibility",
    title: "ThunderDock Mini 7-in-1 — Display Output & Pass-Through Power Guide",
    content:
      "Troubleshoots blank external HDMI display, monitor flicker, and macOS dual-monitor mirroring limits on ThunderDock Mini 7-in-1.",
    chunks: [
      {
        heading: "Step 1: Verify host USB-C port supports DisplayPort Alt Mode",
        content:
          "Some Windows laptop USB-C ports carry data only without DisplayPort Alt Mode video. Confirm the lightning/DP icon next to your laptop port and connect an external PD charger to the hub's PD-IN port.",
      },
      {
        heading: "Step 2: Single vs Dual 4K Display Support",
        content:
          "ThunderDock Mini drives a single 4K60 external display. If you require two independent extended 4K monitors on macOS or Windows workstations, exchange to ThunderDock Pro 12-in-1 Thunderbolt 4 Dock.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "studiobeam-light-bar",
    sourceType: "troubleshooting",
    slug: "studiobeam-mount-flicker-guide",
    title: "StudioBeam Monitor Light Bar — USB Power Flicker & Curved Bezel Fit",
    content:
      "Addresses wireless dimmer pairing, USB power-induced flicker, and curved monitor clamp compatibility on StudioBeam Monitor Light Bar.",
    chunks: [
      {
        heading: "Step 1: Power directly from a 5V/2A adapter instead of monitor USB port",
        content:
          "Many monitor rear USB-A ports supply only 0.5A–0.9A, causing StudioBeam to flicker or drop out at max brightness. Connect the USB-C power cable directly to a dedicated 5V/2A (10W+) USB wall charger.",
      },
      {
        heading: "Step 2: Curved 1000R–1800R Ultrawide Monitor Clamp Check",
        content:
          "StudioBeam Flat-Panel uses a parallel counterweight clamp engineered for flat monitors. On deeply curved ultrawide displays, exchange to StudioBeam Curved Light Bar Pro for a contoured dual-pivot clamp.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: null,
    sourceType: "return_policy",
    slug: "apexpulse-return-exchange-policy",
    title: "ApexPulse Gear Return, Troubleshooting & Exchange Policy",
    content:
      "30-day return window from delivery date. Photographic evidence is requested for damaged, defective, or wrong-item claims. Customers are never blocked from legitimate refunds; troubleshooting is optional and capped at 3 guided steps. Margin-verified instant exchanges ship immediately once confirmed.",
    chunks: [
      {
        heading: "Return Window & Legitimate Refund Guarantee",
        content:
          "All unopened and eligible hardware orders may be returned within 30 days of delivery. Defective or transit-damaged items qualify for immediate full refund or zero-fee replacement exchange after visual evidence verification.",
      },
    ],
  },
  {
    merchantKey: "nordicthread",
    productSlug: "fjord-merino-crew",
    sourceType: "return_policy",
    slug: "nordicthread-fit-exchange-policy",
    title: "NordicThread Studio Size Exchange & Return Policy",
    content:
      "30-day return and instant size-exchange policy for unworn apparel with tags attached. Size exchanges within the same garment line carry zero price difference.",
    chunks: [
      {
        heading: "Instant Size & Fit Exchange",
        content:
          "NordicThread Scandinavian cuts run tailored through the shoulders. Customers needing a size up or down can accept an instant size exchange without waiting for return warehouse inspection.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "pulsebuds-pro-anc",
    sourceType: "manual",
    slug: "pulsebuds-pro-demo-product-manual",
    title: "[Demo Manual] PulseBuds Pro ANC — Specifications, Pairing & Audio Diagnostics",
    content:
      "Synthetic RetainOS demonstration product manual for PulseBuds Pro ANC Earbuds. Covers LED status meanings, Bluetooth 5.4 multipoint pairing, ear tip seal fit check, IPX5 moisture drying precautions, and firmware power-cycle steps.",
    chunks: [
      {
        heading: "[Demo Manual] LED Indicators & Case Battery Verification",
        content:
          "When seated in the charging case with pogo protective films removed, a solid amber LED indicates case charging below 80%, breathing green indicates 80–99%, and solid green indicates full charge. If zero LED response appears after plugging in a USB-C cable, try a 5V/1A–3A adapter for 15 minutes to wake deep-sleep cells.",
      },
      {
        heading: "[Demo Manual] Multipoint Bluetooth 5.4 Switching & Audio Stutter Fix",
        content:
          "PulseBuds Pro maintains two active Bluetooth connections. If audio stutters or drops between laptop and phone during video calls, disable simultaneous Bluetooth LE audio on secondary handhelds or hold both stems for 3 seconds to cycle active host priority.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "pulsebuds-pro-anc",
    sourceType: "review_digest",
    slug: "pulsebuds-pro-demo-review-digest",
    title: "[Demo Content] PulseBuds Pro ANC — Verified Buyer Insights & Setup Notes",
    content:
      "Synthetic demonstration digest summarizing verified buyer reviews for PulseBuds Pro ANC. First-time owners report that removing the clear copper-contact sticker and switching to medium/large silicone tips immediately resolves right-bud no-charge and weak ANC seal reports.",
    chunks: [
      {
        heading: "[Demo Review Digest] Common First-Week Setup Pitfalls",
        content:
          "Across demo buyer feedback, 2-star to 3-star complaints stem mainly from protective transparent films left on copper pogo contacts or default small ear tips reducing low-frequency ANC attenuation. Wipe pins and test M/L ear tips before assuming hardware failure.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "voltcore-65w-slim",
    sourceType: "faq",
    slug: "voltcore-65w-demo-faq-wattage-matrix",
    title: "[Demo FAQ] VoltCore 65W GaN — Laptop Wattage & Cable Compatibility FAQ",
    content:
      "Synthetic RetainOS demonstration FAQ clarifying laptop compatibility for VoltCore 65W Slim vs 100W and 140W GaN models. Explains e-marked 5A cable requirements and expected thermal behavior under continuous charging.",
    chunks: [
      {
        heading: "[Demo FAQ] Why 16-inch Laptops Show Slow Charger on 65W",
        content:
          "Ultrabooks (13-inch) draw 35W–60W peak and charge at full rate on VoltCore 65W. Heavy 15-inch and 16-inch workstation laptops require USB-C PD 3.1 100W or 140W EPR profiles to avoid battery drain during sustained builds; swapping to VoltCore 100W Dual or 140W Pro resolves this immediately.",
      },
      {
        heading: "[Demo FAQ] Thermal Safety & Resetting Over-Current Protection",
        content:
          "VoltCore GaN adapters include automatic thermal and over-current latch protection. Unplug all USB-C cables from both the wall and devices for 30 seconds to reset tripped protection after a surge or shorted third-party cable.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "keycraft-75-mechanical",
    sourceType: "manual",
    slug: "keycraft-75-demo-manual-wireless-switch-guide",
    title: "[Demo Manual] KeyCraft 75% Mechanical Keyboard — Connectivity, Mac/Win Switch & Swap Guide",
    content:
      "Synthetic RetainOS demonstration manual covering wired USB-C, 2.4GHz USB receiver, and Bluetooth 3-host channel switching (Fn+1/2/3), OS toggle switches, and noise dampening switch options.",
    chunks: [
      {
        heading: "[Demo Manual] Pairing Mode & Mac/Windows Modifier Reset",
        content:
          "Flip the rear mode toggle to BT, hold Fn+1 for 4 seconds until key 1 blinks cyan, and select 'KeyCraft 75' in host Bluetooth settings. If Command/Alt keys appear swapped, verify the rear Win/Mac slide switch matches your computer OS.",
      },
      {
        heading: "[Demo Manual] Acoustic Volume vs Switch Choice",
        content:
          "Tactile Brown switches provide a pronounced bump with moderate office audibility. For shared open-office or frequent microphone calls, customers preferring minimal key noise can exchange to KeyCraft 75% Silent Linear Switches.",
      },
    ],
  },
  {
    merchantKey: "apexpulse",
    productSlug: "ergolift-laptop-stand",
    sourceType: "faq",
    slug: "ergolift-stand-demo-fit-faq",
    title: "[Demo FAQ] ErgoLift Precision Laptop Riser — Sizing & Hinge Tension Guide",
    content:
      "Synthetic RetainOS demonstration guide for selecting between ErgoLift Standard (13–14 inch) and Heavy Pro (15–17 inch) plus adjusting hex hinge tension if a stand lowers over time.",
    chunks: [
      {
        heading: "[Demo FAQ] Laptop Weight & Footprint Fit (Standard vs Heavy Pro)",
        content:
          "ErgoLift Standard supports compact 13–14 inch laptops up to 2.0 kg. For heavier 15–17 inch workstation laptops exhibiting palm-rest bounce or desk wobble, exchange to ErgoLift Heavy Pro for a wider base plate and dual reinforced torque hinges.",
      },
    ],
  },
  {
    merchantKey: "nordicthread",
    productSlug: "fjord-merino-crew",
    sourceType: "manual",
    slug: "fjord-merino-demo-care-sizing-manual",
    title: "[Demo Manual] Fjord 100% Merino Knit — Sizing Fit & Cold-Wash Care Manual",
    content:
      "Synthetic RetainOS demonstration care and fit manual for Fjord Merino Crewneck. Covers chest/shoulder garment measurements, pilling reduction, and flat-dry wool care.",
    chunks: [
      {
        heading: "[Demo Manual] Tailored Shoulder Cut & Size-Up Layering Guidance",
        content:
          "Fjord Merino Crew uses a Scandinavian tailored silhouette across chest and shoulders. Medium fits a 38–40 inch chest cleanly over tees; customers planning button-down oxford layering should exchange up to Large.",
      },
      {
        heading: "[Demo Manual] Cold Gentle Wash & De-Pilling Instructions",
        content:
          "Machine wash cold (30C max) on wool cycle with mild pH-neutral detergent, reshape while damp, and dry flat away from direct heat. Never tumble dry, as high heat shrinks extra-fine 19.5-micron merino fibers.",
      },
    ],
  },
];
