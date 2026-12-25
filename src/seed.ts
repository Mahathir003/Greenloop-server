import { ObjectId } from "mongodb";
import { env } from "./config/env.js";
import { connectDatabase } from "./config/db.js";
import { initAuth } from "./config/auth.js";
import { WasteCategoryModel, IWasteCategory } from "./models/WasteCategory.js";
import { ServiceAreaModel, IServiceArea } from "./models/ServiceArea.js";
import { RecyclingCenterModel, IRecyclingCenter } from "./models/RecyclingCenter.js";
import { CollectionRequestModel } from "./models/CollectionRequest.js";
import { PaymentModel } from "./models/Payment.js";
import { NotificationModel } from "./models/Notification.js";
import { slugify, roundMoney } from "./utils/helpers.js";

async function ensureUser(
  auth: ReturnType<typeof initAuth>,
  db: Awaited<ReturnType<typeof connectDatabase>>["db"],
  input: {
    name: string;
    email: string;
    password: string;
    phone: string;
    address: string;
    role: "ADMIN" | "OPERATOR" | "CUSTOMER";
  }
) {
  const email = input.email.toLowerCase();
  let existing = await db.collection("user").findOne({ email });

  if (!existing) {
    const created = await auth.api.signUpEmail({
      body: {
        name: input.name,
        email,
        password: input.password,
        phone: input.phone,
        address: input.address,
      },
    });
    const userId = created.user.id;
    const filter = ObjectId.isValid(userId)
      ? { $or: [{ id: userId }, { _id: new ObjectId(userId) }] }
      : { id: userId };

    await db.collection("user").updateOne(filter, {
      $set: {
        role: input.role,
        phone: input.phone,
        address: input.address,
        isActive: true,
        updatedAt: new Date(),
      },
    });
    existing = await db.collection("user").findOne({ email });
    console.log(`Created ${input.role} account: ${email}`);
  } else {
    await db.collection("user").updateOne(
      { _id: existing._id },
      { $set: { role: input.role, isActive: true } }
    );
    console.log(`${input.role} account already exists: ${email}`);
  }

  return {
    id: (existing!.id as string) || existing!._id.toString(),
    name: String(existing!.name),
    email: String(existing!.email),
    phone: String(existing!.phone || input.phone),
  };
}

async function seed() {
  const { db, client } = await connectDatabase();
  const auth = initAuth(db, client);

  // 1. Seed Users (Admin, 2 Operators, 2 Customers)
  const admin = await ensureUser(auth, db, {
    name: env.ADMIN_NAME,
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    phone: "+1-555-0100",
    address: "100 Eco Plaza, Green City",
    role: "ADMIN",
  });

  const operator1 = await ensureUser(auth, db, {
    name: "Marcus Rivera",
    email: env.OPERATOR_EMAIL,
    password: env.OPERATOR_PASSWORD,
    phone: "+1-555-0111",
    address: "42 Fleet Yard Ave, Green City",
    role: "OPERATOR",
  });

  const operator2 = await ensureUser(auth, db, {
    name: "Nadia Rahman",
    email: "nadia.operator@greenloop.eco",
    password: env.OPERATOR_PASSWORD,
    phone: "+1-555-0112",
    address: "88 Transit Hub Rd, Green City",
    role: "OPERATOR",
  });

  const customer1 = await ensureUser(auth, db, {
    name: "Elena Brooks",
    email: env.CUSTOMER_EMAIL,
    password: env.CUSTOMER_PASSWORD,
    phone: "+1-555-0201",
    address: "214 Maple Grove St, Apt 4B",
    role: "CUSTOMER",
  });

  const customer2 = await ensureUser(auth, db, {
    name: "Tariq Ahmed",
    email: "tariq.customer@greenloop.eco",
    password: env.CUSTOMER_PASSWORD,
    phone: "+1-555-0202",
    address: "77 Riverview Terrace",
    role: "CUSTOMER",
  });

  // 2. Seed Waste Categories
  const categorySeeds = [
    {
      name: "Plastic",
      description:
        "Clean PET bottles, HDPE jugs, rigid food containers, and clean packaging plastics collected for mechanical sorting and flake recycling.",
      examples: ["PET water bottles", "Milk jugs", "Shampoo bottles", "Clean food tubs", "Plastic crates"],
      pricePerKg: 1.5,
      imageUrl: "https://images.unsplash.com/photo-1611284446314-60a58ac0deb9?auto=format&fit=crop&w=900&q=80",
      isActive: true,
    },
    {
      name: "Paper & Cardboard",
      description:
        "Dry newspapers, flattened shipping boxes, office paper, and clean kraft packaging pulped into recycled paper stock.",
      examples: ["Corrugated cardboard", "Office paper", "Newspapers", "Magazines", "Kraft paper bags"],
      pricePerKg: 0.9,
      imageUrl: "https://images.unsplash.com/photo-1595278069441-2cf29f8005a4?auto=format&fit=crop&w=900&q=80",
      isActive: true,
    },
    {
      name: "Glass",
      description:
        "Color-sorted glass bottles and food jars crushed into clean cullet and remelted endlessly without quality loss.",
      examples: ["Clear glass jars", "Green beverage bottles", "Amber bottles", "Sauce & condiment jars"],
      pricePerKg: 1.1,
      imageUrl: "https://images.unsplash.com/photo-1532996122724-e3c354a0b15b?auto=format&fit=crop&w=900&q=80",
      isActive: true,
    },
    {
      name: "Metal",
      description:
        "Aluminum beverage cans, tin food containers, and clean scrap metal recovered with massive energy savings over virgin ore.",
      examples: ["Aluminum soda cans", "Tin food cans", "Clean foil trays", "Metal bottle caps", "Steel scrap"],
      pricePerKg: 2.2,
      imageUrl: "/images/cat-metal.jpg",
      isActive: true,
    },
    {
      name: "Organic Waste",
      description:
        "Biodegradable kitchen scraps, coffee grounds, and yard trimmings processed into nutrient-rich municipal compost.",
      examples: ["Fruit & vegetable peels", "Coffee grounds", "Eggshells", "Dry leaves", "Garden trimmings"],
      pricePerKg: 0.65,
      imageUrl: "/images/cat-organic.jpg",
      isActive: true,
    },
    {
      name: "E-Waste",
      description:
        "Safely dismantled household electronics, cables, chargers, and small appliances ensuring hazardous metals stay out of landfills.",
      examples: ["Old smartphones", "Laptop chargers", "Keyboards & mice", "Small routers", "Circuit boards"],
      pricePerKg: 3.5,
      imageUrl: "https://images.unsplash.com/photo-1550009158-9ebf69173e03?auto=format&fit=crop&w=900&q=80",
      isActive: true,
    },
  ];

  const categories: IWasteCategory[] = [];
  for (const cat of categorySeeds) {
    const doc = await WasteCategoryModel.findOneAndUpdate(
      { slug: slugify(cat.name) },
      { $setOnInsert: { ...cat, slug: slugify(cat.name) } },
      { upsert: true, new: true }
    );
    categories.push(doc);
  }
  console.log(`Seeded ${categories.length} waste categories.`);

  // 3. Seed Service Areas
  const areaSeeds = [
    { name: "Downtown Eco District", city: "Metro City", description: "Daily electric-van pickups for apartments, cafes, and offices." },
    { name: "Greenfield Heights", city: "Metro City", description: "Residential neighborhood with curb and doorstep sorting pickups." },
    { name: "Harborview Park", city: "Coastline", description: "Coastal residential zone focused on plastic and glass recovery." },
    { name: "Oakridge Business Hub", city: "Metro City", description: "Commercial paper, cardboard, and e-waste pickup routes." },
    { name: "Meadowbrook West", city: "Northside", description: "Suburban organic composting and mixed recycling collections." },
  ];

  const areas: IServiceArea[] = [];
  for (const area of areaSeeds) {
    const doc = await ServiceAreaModel.findOneAndUpdate(
      { name: area.name, city: area.city },
      { $setOnInsert: { ...area, isActive: true } },
      { upsert: true, new: true }
    );
    areas.push(doc);
  }
  console.log(`Seeded ${areas.length} service areas.`);

  // 4. Seed Recycling Centers
  const centerSeeds = [
    { name: "GreenLoop Central MRF", city: "Metro City", address: "500 Recovery Blvd", contactPhone: "+1-555-0301" },
    { name: "Coastal Glass & Metal Hub", city: "Coastline", address: "12 Pier Way", contactPhone: "+1-555-0302" },
    { name: "Northside Compost & Bio Park", city: "Northside", address: "90 Meadow Ln", contactPhone: "+1-555-0303" },
  ];

  const centers: IRecyclingCenter[] = [];
  for (const c of centerSeeds) {
    const doc = await RecyclingCenterModel.findOneAndUpdate(
      { name: c.name },
      { $setOnInsert: { ...c, isActive: true } },
      { upsert: true, new: true }
    );
    centers.push(doc);
  }
  console.log(`Seeded ${centers.length} recycling centers.`);

  // 5. Seed Realistic Collection Requests if none exist yet
  const existingReqCount = await CollectionRequestModel.countDocuments();
  if (existingReqCount === 0) {
    const catBySlug = (s: string) => categories.find((c) => c.slug === s)!;
    const monthsAgo = (m: number, day = 12) => {
      const d = new Date();
      d.setMonth(d.getMonth() - m);
      d.setDate(day);
      return d;
    };

    // Completed Request 1 (3 months ago)
    const c1Items = [
      {
        categoryId: catBySlug("plastic")._id,
        categoryName: "Plastic",
        categoryImage: catBySlug("plastic").imageUrl,
        unitPrice: 1.5,
        estimatedWeightKg: 12,
        actualWeightKg: 14,
        recyclableWeightKg: 11.5,
        nonRecyclableWeightKg: 2.5,
        recyclingCenterId: centers[0]._id,
        recyclingCenterName: centers[0].name,
        processingNotes: "PET bottles baled cleanly.",
        processingStatus: "PROCESSED" as const,
        processedAt: monthsAgo(3, 15),
      },
      {
        categoryId: catBySlug("paper-cardboard")._id,
        categoryName: "Paper & Cardboard",
        categoryImage: catBySlug("paper-cardboard").imageUrl,
        unitPrice: 0.9,
        estimatedWeightKg: 20,
        actualWeightKg: 22,
        recyclableWeightKg: 20,
        nonRecyclableWeightKg: 2,
        recyclingCenterId: centers[0]._id,
        recyclingCenterName: centers[0].name,
        processingNotes: "Dry cardboard sent for pulping.",
        processingStatus: "PROCESSED" as const,
        processedAt: monthsAgo(3, 15),
      },
    ];
    const req1Fee = roundMoney(14 * 1.5 + 22 * 0.9);
    const req1 = await CollectionRequestModel.create({
      requestNumber: "GL-2026-0001",
      customerId: customer1.id,
      customerSnapshot: customer1,
      operatorId: operator1.id,
      operatorSnapshot: operator1,
      serviceAreaId: areas[0]._id,
      areaSnapshot: { name: areas[0].name, city: areas[0].city },
      pickupAddress: "214 Maple Grove St, Apt 4B",
      preferredDate: monthsAgo(3, 12),
      preferredTimeSlot: "09:00 AM - 12:00 PM",
      confirmedDate: monthsAgo(3, 12),
      confirmedTimeSlot: "09:00 AM - 12:00 PM",
      collectionDate: monthsAgo(3, 12),
      collectionNotes: "Cleanly sorted in two labeled bags.",
      items: c1Items,
      estimatedFee: roundMoney(12 * 1.5 + 20 * 0.9),
      finalFee: req1Fee,
      status: "COMPLETED",
      paymentStatus: "PAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted", changedBy: customer1.id, changedByRole: "CUSTOMER", changedAt: monthsAgo(3, 10) },
        { status: "APPROVED", note: "Assigned Marcus", changedBy: admin.id, changedByRole: "ADMIN", changedAt: monthsAgo(3, 11) },
        { status: "SCHEDULED", note: "Morning slot confirmed", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: monthsAgo(3, 11) },
        { status: "COLLECTED", note: "Weighed at doorstep", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: monthsAgo(3, 12) },
        { status: "AWAITING_PAYMENT", note: "Final fee ready", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: monthsAgo(3, 12) },
        { status: "PAID", note: "Stripe verified", changedBy: "STRIPE_GATEWAY", changedByRole: "SYSTEM", changedAt: monthsAgo(3, 13) },
        { status: "COMPLETED", note: "Sorted & recycled", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: monthsAgo(3, 15) },
      ],
      createdAt: monthsAgo(3, 10),
    });
    await PaymentModel.create({
      requestId: req1._id,
      requestNumber: req1.requestNumber,
      customerId: customer1.id,
      transactionId: "pi_seed_0001",
      stripeSessionId: "cs_seed_0001",
      amount: req1Fee,
      currency: "usd",
      method: "STRIPE",
      status: "PAID",
      paidAt: monthsAgo(3, 13),
    });

    // Completed Request 2 (2 months ago)
    const req2Fee = roundMoney(10 * 2.2 + 18 * 1.1);
    const req2 = await CollectionRequestModel.create({
      requestNumber: "GL-2026-0002",
      customerId: customer2.id,
      customerSnapshot: customer2,
      operatorId: operator2.id,
      operatorSnapshot: operator2,
      serviceAreaId: areas[2]._id,
      areaSnapshot: { name: areas[2].name, city: areas[2].city },
      pickupAddress: "77 Riverview Terrace",
      preferredDate: monthsAgo(2, 14),
      preferredTimeSlot: "01:00 PM - 04:00 PM",
      confirmedDate: monthsAgo(2, 14),
      confirmedTimeSlot: "01:00 PM - 04:00 PM",
      collectionDate: monthsAgo(2, 14),
      items: [
        {
          categoryId: catBySlug("metal")._id,
          categoryName: "Metal",
          categoryImage: catBySlug("metal").imageUrl,
          unitPrice: 2.2,
          estimatedWeightKg: 8,
          actualWeightKg: 10,
          recyclableWeightKg: 9.5,
          nonRecyclableWeightKg: 0.5,
          recyclingCenterId: centers[1]._id,
          recyclingCenterName: centers[1].name,
          processingStatus: "PROCESSED",
          processedAt: monthsAgo(2, 16),
        },
        {
          categoryId: catBySlug("glass")._id,
          categoryName: "Glass",
          categoryImage: catBySlug("glass").imageUrl,
          unitPrice: 1.1,
          estimatedWeightKg: 16,
          actualWeightKg: 18,
          recyclableWeightKg: 16,
          nonRecyclableWeightKg: 2,
          recyclingCenterId: centers[1]._id,
          recyclingCenterName: centers[1].name,
          processingStatus: "PROCESSED",
          processedAt: monthsAgo(2, 16),
        },
      ],
      estimatedFee: roundMoney(8 * 2.2 + 16 * 1.1),
      finalFee: req2Fee,
      status: "COMPLETED",
      paymentStatus: "PAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted", changedBy: customer2.id, changedByRole: "CUSTOMER", changedAt: monthsAgo(2, 12) },
        { status: "COMPLETED", note: "Processed at Coastal Hub", changedBy: operator2.id, changedByRole: "OPERATOR", changedAt: monthsAgo(2, 16) },
      ],
      createdAt: monthsAgo(2, 12),
    });
    await PaymentModel.create({
      requestId: req2._id,
      requestNumber: req2.requestNumber,
      customerId: customer2.id,
      transactionId: "pi_seed_0002",
      stripeSessionId: "cs_seed_0002",
      amount: req2Fee,
      currency: "usd",
      method: "STRIPE",
      status: "PAID",
      paidAt: monthsAgo(2, 15),
    });

    // Completed Request 3 (1 month ago - organic + e-waste)
    const req3Fee = roundMoney(25 * 0.65 + 6 * 3.5);
    const req3 = await CollectionRequestModel.create({
      requestNumber: "GL-2026-0003",
      customerId: customer1.id,
      customerSnapshot: customer1,
      operatorId: operator1.id,
      operatorSnapshot: operator1,
      serviceAreaId: areas[4]._id,
      areaSnapshot: { name: areas[4].name, city: areas[4].city },
      pickupAddress: "214 Maple Grove St, Apt 4B",
      preferredDate: monthsAgo(1, 8),
      preferredTimeSlot: "09:00 AM - 12:00 PM",
      confirmedDate: monthsAgo(1, 8),
      confirmedTimeSlot: "09:00 AM - 12:00 PM",
      collectionDate: monthsAgo(1, 8),
      items: [
        {
          categoryId: catBySlug("organic-waste")._id,
          categoryName: "Organic Waste",
          categoryImage: catBySlug("organic-waste").imageUrl,
          unitPrice: 0.65,
          estimatedWeightKg: 22,
          actualWeightKg: 25,
          recyclableWeightKg: 23,
          nonRecyclableWeightKg: 2,
          recyclingCenterId: centers[2]._id,
          recyclingCenterName: centers[2].name,
          processingStatus: "PROCESSED",
          processedAt: monthsAgo(1, 10),
        },
        {
          categoryId: catBySlug("e-waste")._id,
          categoryName: "E-Waste",
          categoryImage: catBySlug("e-waste").imageUrl,
          unitPrice: 3.5,
          estimatedWeightKg: 5,
          actualWeightKg: 6,
          recyclableWeightKg: 4.5,
          nonRecyclableWeightKg: 1.5,
          recyclingCenterId: centers[0]._id,
          recyclingCenterName: centers[0].name,
          processingStatus: "PROCESSED",
          processedAt: monthsAgo(1, 10),
        },
      ],
      estimatedFee: roundMoney(22 * 0.65 + 5 * 3.5),
      finalFee: req3Fee,
      status: "COMPLETED",
      paymentStatus: "PAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted", changedBy: customer1.id, changedByRole: "CUSTOMER", changedAt: monthsAgo(1, 6) },
        { status: "COMPLETED", note: "Composted & dismantled", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: monthsAgo(1, 10) },
      ],
      createdAt: monthsAgo(1, 6),
    });
    await PaymentModel.create({
      requestId: req3._id,
      requestNumber: req3.requestNumber,
      customerId: customer1.id,
      transactionId: "pi_seed_0003",
      stripeSessionId: "cs_seed_0003",
      amount: req3Fee,
      currency: "usd",
      method: "STRIPE",
      status: "PAID",
      paidAt: monthsAgo(1, 9),
    });

    // PAID request ready for Operator Recycling demo
    const req4Fee = roundMoney(12 * 1.5);
    const req4 = await CollectionRequestModel.create({
      requestNumber: "GL-2026-0004",
      customerId: customer1.id,
      customerSnapshot: customer1,
      operatorId: operator1.id,
      operatorSnapshot: operator1,
      serviceAreaId: areas[1]._id,
      areaSnapshot: { name: areas[1].name, city: areas[1].city },
      pickupAddress: "214 Maple Grove St, Apt 4B",
      preferredDate: new Date(),
      preferredTimeSlot: "09:00 AM - 12:00 PM",
      confirmedDate: new Date(),
      confirmedTimeSlot: "09:00 AM - 12:00 PM",
      collectionDate: new Date(),
      items: [
        {
          categoryId: catBySlug("plastic")._id,
          categoryName: "Plastic",
          categoryImage: catBySlug("plastic").imageUrl,
          unitPrice: 1.5,
          estimatedWeightKg: 10,
          actualWeightKg: 12,
          processingStatus: "PENDING",
        },
      ],
      estimatedFee: 15,
      finalFee: req4Fee,
      status: "PAID",
      paymentStatus: "PAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted", changedBy: customer1.id, changedByRole: "CUSTOMER", changedAt: new Date() },
        { status: "PAID", note: "Ready for sorting", changedBy: "STRIPE_GATEWAY", changedByRole: "SYSTEM", changedAt: new Date() },
      ],
    });
    await PaymentModel.create({
      requestId: req4._id,
      requestNumber: req4.requestNumber,
      customerId: customer1.id,
      transactionId: "pi_seed_0004",
      stripeSessionId: "cs_seed_0004",
      amount: req4Fee,
      currency: "usd",
      method: "STRIPE",
      status: "PAID",
      paidAt: new Date(),
    });

    // SCHEDULED request ready for Operator Collection demo
    await CollectionRequestModel.create({
      requestNumber: "GL-2026-0005",
      customerId: customer1.id,
      customerSnapshot: customer1,
      operatorId: operator1.id,
      operatorSnapshot: operator1,
      serviceAreaId: areas[0]._id,
      areaSnapshot: { name: areas[0].name, city: areas[0].city },
      pickupAddress: "214 Maple Grove St, Apt 4B",
      preferredDate: new Date(Date.now() + 86400000 * 2),
      preferredTimeSlot: "01:00 PM - 04:00 PM",
      confirmedDate: new Date(Date.now() + 86400000 * 2),
      confirmedTimeSlot: "01:00 PM - 04:00 PM",
      instructions: "Leave bins by the side gate.",
      items: [
        {
          categoryId: catBySlug("paper-cardboard")._id,
          categoryName: "Paper & Cardboard",
          categoryImage: catBySlug("paper-cardboard").imageUrl,
          unitPrice: 0.9,
          estimatedWeightKg: 15,
          processingStatus: "PENDING",
        },
        {
          categoryId: catBySlug("glass")._id,
          categoryName: "Glass",
          categoryImage: catBySlug("glass").imageUrl,
          unitPrice: 1.1,
          estimatedWeightKg: 8,
          processingStatus: "PENDING",
        },
      ],
      estimatedFee: roundMoney(15 * 0.9 + 8 * 1.1),
      status: "SCHEDULED",
      paymentStatus: "UNPAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted", changedBy: customer1.id, changedByRole: "CUSTOMER", changedAt: new Date() },
        { status: "APPROVED", note: "Assigned Marcus Rivera", changedBy: admin.id, changedByRole: "ADMIN", changedAt: new Date() },
        { status: "SCHEDULED", note: "Confirmed afternoon pickup", changedBy: operator1.id, changedByRole: "OPERATOR", changedAt: new Date() },
      ],
    });

    // REQUESTED request ready for Admin Approval demo
    await CollectionRequestModel.create({
      requestNumber: "GL-2026-0006",
      customerId: customer2.id,
      customerSnapshot: customer2,
      serviceAreaId: areas[3]._id,
      areaSnapshot: { name: areas[3].name, city: areas[3].city },
      pickupAddress: "145 Commerce Ave, Suite 300",
      preferredDate: new Date(Date.now() + 86400000 * 3),
      preferredTimeSlot: "09:00 AM - 12:00 PM",
      instructions: "Office e-waste boxes ready at reception.",
      items: [
        {
          categoryId: catBySlug("e-waste")._id,
          categoryName: "E-Waste",
          categoryImage: catBySlug("e-waste").imageUrl,
          unitPrice: 3.5,
          estimatedWeightKg: 14,
          description: "Retired monitors, cables, and keyboards",
          processingStatus: "PENDING",
        },
      ],
      estimatedFee: roundMoney(14 * 3.5),
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      statusHistory: [
        { status: "REQUESTED", note: "Submitted by customer", changedBy: customer2.id, changedByRole: "CUSTOMER", changedAt: new Date() },
      ],
    });

    // Welcome notifications
    await NotificationModel.insertMany([
      {
        userId: customer1.id,
        title: "Welcome to GreenLoop!",
        message: "Track your active waste pickups, payments, and recycling impact right here.",
        type: "SYSTEM",
        link: "/dashboard/requests",
      },
      {
        userId: operator1.id,
        title: "Active Assignments Ready",
        message: "You have scheduled pickups and a paid batch ready for recycling processing.",
        type: "SYSTEM",
        link: "/operator/requests",
      },
      {
        userId: admin.id,
        title: "Pending Approval",
        message: "Request GL-2026-0006 is awaiting approval and operator assignment.",
        type: "NEW_REQUEST",
        link: "/admin/requests",
      },
    ]);

    console.log("Seeded 6 sample collection requests, payments, and notifications.");
  } else {
    console.log(`Skipped sample requests (${existingReqCount} already present).`);
  }

  console.log("\n=== Seed Complete ===");
  console.log(`Admin:    ${env.ADMIN_EMAIL} / ${env.ADMIN_PASSWORD}`);
  console.log(`Operator: ${env.OPERATOR_EMAIL} / ${env.OPERATOR_PASSWORD}`);
  console.log(`Customer: ${env.CUSTOMER_EMAIL} / ${env.CUSTOMER_PASSWORD}`);

  await client.close();
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
