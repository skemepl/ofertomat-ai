import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Seedowanie bazy danych OfertoMat AI...');

  // 1. Dostawcy
  const stalbud = await prisma.supplier.upsert({
    where: { normalizedName: 'stalbud hurt sp z oo' },
    update: {},
    create: {
      name: 'StalBud Hurt Sp. z o.o.',
      normalizedName: 'stalbud hurt sp z oo',
      taxId: '5213849201',
      email: 'oferty@stalbudhurt.pl',
      avgLeadTimeDays: 3,
    },
  });

  const europanel = await prisma.supplier.upsert({
    where: { normalizedName: 'europanel gmbh' },
    update: {},
    create: {
      name: 'EuroPanel GmbH (EUR)',
      normalizedName: 'europanel gmbh',
      taxId: 'DE298412093',
      email: 'export@europanel.de',
      avgLeadTimeDays: 10,
    },
  });

  const izolacje24 = await prisma.supplier.upsert({
    where: { normalizedName: 'izolacje24 hurtownia budowlana' },
    update: {},
    create: {
      name: 'Izolacje24 Hurtownia Budowlana',
      normalizedName: 'izolacje24 hurtownia budowlana',
      taxId: '7811928374',
      email: 'wyceny@izolacje24.pl',
      avgLeadTimeDays: 2,
    },
  });

  // 2. Kanoniczne produkty
  const pPir = await prisma.canonicalProduct.upsert({
    where: { normalizedKey: '100mm_pir_plyta_ral7016_warstwowa' },
    update: {},
    create: {
      canonicalName: 'Płyta warstwowa PIR 100mm RAL7016',
      normalizedKey: '100mm_pir_plyta_ral7016_warstwowa',
      manufacturerSku: 'PIR-W-100-7016',
      category: 'Obudowa hal',
      baseUnit: 'M2',
      attributesJson: { thicknessMm: '100mm', color: 'RAL7016', core: 'PIR' },
    },
  });

  const pWelna = await prisma.canonicalProduct.upsert({
    where: { normalizedKey: '150mm_mineralna_welna' },
    update: {},
    create: {
      canonicalName: 'Wełna mineralna fasadowa 150mm λ=0,035',
      normalizedKey: '150mm_mineralna_welna',
      manufacturerSku: 'WM-FAS-150-035',
      category: 'Izolacje',
      baseUnit: 'M2',
    },
  });

  const pObrobka = await prisma.canonicalProduct.upsert({
    where: { normalizedKey: 'blacharska_narozna_obrobka_ral7016' },
    update: {},
    create: {
      canonicalName: 'Obróbka blacharska narożna 0,5mm RAL7016',
      normalizedKey: 'blacharska_narozna_obrobka_ral7016',
      manufacturerSku: 'OBR-NAR-7016',
      category: 'Akcesoria',
      baseUnit: 'MB',
    },
  });

  const pWkrety = await prisma.canonicalProduct.upsert({
    where: { normalizedKey: '55x150_farmerski_ral7016_wkret' },
    update: {},
    create: {
      canonicalName: 'Wkręt samowiercący do płyt PIR 5,5x150 RAL7016',
      normalizedKey: '55x150_farmerski_ral7016_wkret',
      manufacturerSku: 'WKR-PIR-55150',
      category: 'Zamocowania',
      baseUnit: 'SZT',
    },
  });

  // 3. Historia cen (sprzed 3 miesięcy — wykrywanie podwyżek)
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

  await prisma.priceHistory.createMany({
    data: [
      {
        canonicalProductId: pPir.id,
        supplierId: stalbud.id,
        sku: pPir.manufacturerSku,
        unit: 'M2',
        unitPriceNetPln: 112.0,
        originalCurrency: 'PLN',
        originalUnitPrice: 112.0,
        recordedAt: threeMonthsAgo,
        sourceProjectCode: 'ZAP/2026/0011',
      },
      {
        canonicalProductId: pWelna.id,
        supplierId: izolacje24.id,
        sku: pWelna.manufacturerSku,
        unit: 'M2',
        unitPriceNetPln: 56.5,
        originalCurrency: 'PLN',
        originalUnitPrice: 56.5,
        recordedAt: threeMonthsAgo,
        sourceProjectCode: 'ZAP/2026/0011',
      },
    ],
  });

  // 4. Projekt demo
  const project = await prisma.project.upsert({
    where: { code: 'ZAP/2026/0042' },
    update: {},
    create: {
      code: 'ZAP/2026/0042',
      name: 'Hala Magazynowa Konin — Obudowa i Izolacja',
      clientName: 'LogiPark Wielkopolska Sp. z o.o.',
      status: 'READY',
      defaultMarginType: 'PERCENT',
      defaultMarginValue: 14.0,
      estimatedSavingsPln: 9842.0,
    },
  });

  // 5. Trzy oferty (PDF, XLSX w EUR, E-mail)
  const offer1 = await prisma.offer.create({
    data: {
      projectId: project.id,
      supplierId: stalbud.id,
      sourceType: 'PDF',
      originalFileName: 'StalBud_Oferta_2026_884.pdf',
      offerNumber: 'OF/SB/2026/884',
      offerDate: new Date(),
      currency: 'PLN',
      exchangeRateToPln: 1.0,
      deliveryTerms: 'DAP Konin (transport gratis pow. 25 tys.)',
      leadTimeDays: 3,
      paymentTerms: 'Przelew 30 dni',
      parseStatus: 'PARSED',
      items: {
        create: [
          {
            canonicalProductId: pPir.id,
            lineNumber: 1,
            nazwaOryginalna: 'Płyta warstwowa PIR 100mm RAL7016 ścienna',
            nazwaZnormalizowana: pPir.canonicalName,
            kodProducentaSku: pPir.manufacturerSku,
            ilosc: 420,
            jednostka: 'M2',
            cenaNettoJedn: 124.5,
            cenaNettoJednPln: 124.5,
            wartoscNetto: 52290,
            wartoscNettoPln: 52290,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            dostepnoscOpis: 'Od ręki (magazyn Poznań)',
            czasDostawyDni: 2,
          },
          {
            canonicalProductId: pWelna.id,
            lineNumber: 2,
            nazwaOryginalna: 'Wełna fasadowa 150mm (paczka 3,6m2)',
            nazwaZnormalizowana: pWelna.canonicalName,
            kodProducentaSku: pWelna.manufacturerSku,
            ilosc: 360,
            jednostka: 'M2',
            cenaNettoJedn: 64.0,
            cenaNettoJednPln: 64.0,
            wartoscNetto: 23040,
            wartoscNettoPln: 23040,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            dostepnoscOpis: 'Dostępna',
            czasDostawyDni: 3,
            przeliczonoZJednostki: 'OPAK',
            wspolczynnikPrzeliczenia: 3.6,
            oryginalnaCenaJedn: 230.4,
          },
          {
            canonicalProductId: pObrobka.id,
            lineNumber: 3,
            nazwaOryginalna: 'Obróbka narożna 0,5mm antracyt dł. 2m',
            nazwaZnormalizowana: pObrobka.canonicalName,
            kodProducentaSku: pObrobka.manufacturerSku,
            ilosc: 180,
            jednostka: 'MB',
            cenaNettoJedn: 28.5,
            cenaNettoJednPln: 28.5,
            wartoscNetto: 5130,
            wartoscNettoPln: 5130,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            czasDostawyDni: 3,
          },
          {
            canonicalProductId: pWkrety.id,
            lineNumber: 4,
            nazwaOryginalna: 'Wkręty do płyt PIR 5,5x150 RAL7016',
            nazwaZnormalizowana: pWkrety.canonicalName,
            kodProducentaSku: pWkrety.manufacturerSku,
            ilosc: 2000,
            jednostka: 'SZT',
            cenaNettoJedn: 1.48,
            cenaNettoJednPln: 1.48,
            wartoscNetto: 2960,
            wartoscNettoPln: 2960,
            stawkaVat: 23,
            dostepnosc: 'LOW_STOCK',
            dostepnoscOpis: 'Ostatnie 2200 szt.',
            czasDostawyDni: 2,
          },
        ],
      },
    },
  });

  await prisma.offer.create({
    data: {
      projectId: project.id,
      supplierId: europanel.id,
      sourceType: 'XLSX',
      originalFileName: 'EuroPanel_Quote_DE_4412.xlsx',
      offerNumber: 'EP-2026-4412',
      offerDate: new Date(),
      currency: 'EUR',
      exchangeRateToPln: 4.315,
      deliveryTerms: 'FCA Berlin / transport 380 EUR',
      leadTimeDays: 14,
      paymentTerms: 'Przedpłata 50%',
      parseStatus: 'PARSED',
      items: {
        create: [
          {
            canonicalProductId: pPir.id,
            lineNumber: 1,
            nazwaOryginalna: 'Panel ścienny 10cm antracyt PIR Core',
            nazwaZnormalizowana: pPir.canonicalName,
            kodProducentaSku: 'EP-100-7016',
            ilosc: 420,
            jednostka: 'M2',
            cenaNettoJedn: 27.2,
            cenaNettoJednPln: 117.37,
            wartoscNetto: 11424,
            wartoscNettoPln: 49295.4,
            stawkaVat: 23,
            dostepnosc: 'ON_ORDER',
            dostepnoscOpis: 'Produkcja 2-3 tyg.',
            czasDostawyDni: 14,
            pewnoscDopasowania: 0.91,
          },
          {
            canonicalProductId: pWelna.id,
            lineNumber: 2,
            nazwaOryginalna: 'Mineralwolle Fassade 150mm 035',
            nazwaZnormalizowana: pWelna.canonicalName,
            ilosc: 360,
            jednostka: 'M2',
            cenaNettoJedn: 15.8,
            cenaNettoJednPln: 68.18,
            wartoscNetto: 5688,
            wartoscNettoPln: 24544.8,
            stawkaVat: 23,
            dostepnosc: 'OUT_OF_STOCK',
            dostepnoscOpis: 'Brak magazynowy',
            czasDostawyDni: 21,
          },
          {
            canonicalProductId: pObrobka.id,
            lineNumber: 3,
            nazwaOryginalna: 'Eckblech 0.5mm RAL7016',
            nazwaZnormalizowana: pObrobka.canonicalName,
            ilosc: 180,
            jednostka: 'MB',
            cenaNettoJedn: 6.1,
            cenaNettoJednPln: 26.32,
            wartoscNetto: 1098,
            wartoscNettoPln: 4737.6,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            czasDostawyDni: 7,
          },
        ],
      },
    },
  });

  await prisma.offer.create({
    data: {
      projectId: project.id,
      supplierId: izolacje24.id,
      sourceType: 'EMAIL_TEXT',
      originalFileName: 'email_Izolacje24.txt',
      offerNumber: 'IZ24/MAIL/902',
      offerDate: new Date(),
      currency: 'PLN',
      exchangeRateToPln: 1.0,
      deliveryTerms: 'Dostawa HDS w cenie',
      leadTimeDays: 2,
      paymentTerms: 'Przelew 14 dni',
      parseStatus: 'NEEDS_REVIEW',
      items: {
        create: [
          {
            canonicalProductId: pPir.id,
            lineNumber: 1,
            nazwaOryginalna: 'Płyta PIR 100 grafit ścienna',
            nazwaZnormalizowana: pPir.canonicalName,
            ilosc: 420,
            jednostka: 'M2',
            cenaNettoJedn: 131.0,
            cenaNettoJednPln: 131.0,
            wartoscNetto: 55020,
            wartoscNettoPln: 55020,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            dostepnoscOpis: 'Od ręki',
            czasDostawyDni: 2,
          },
          {
            canonicalProductId: pWelna.id,
            lineNumber: 2,
            nazwaOryginalna: 'Wełna skalna fasadowa 150mm 0,035',
            nazwaZnormalizowana: pWelna.canonicalName,
            kodProducentaSku: pWelna.manufacturerSku,
            ilosc: 360,
            jednostka: 'M2',
            cenaNettoJedn: 58.9,
            cenaNettoJednPln: 58.9,
            wartoscNetto: 21204,
            wartoscNettoPln: 21204,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            dostepnoscOpis: 'Od ręki (48h)',
            czasDostawyDni: 2,
          },
          {
            canonicalProductId: pObrobka.id,
            lineNumber: 3,
            nazwaOryginalna: 'Obróbki narożne RAL7016 0,5mm',
            nazwaZnormalizowana: pObrobka.canonicalName,
            ilosc: 180,
            jednostka: 'MB',
            cenaNettoJedn: 31.2,
            cenaNettoJednPln: 31.2,
            wartoscNetto: 5616,
            wartoscNettoPln: 5616,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            czasDostawyDni: 2,
            wymagaWeryfikacji: true,
            uwagiParsowania: 'Brak podanej szerokości rozwinięcia obróbki w treści maila.',
          },
          {
            canonicalProductId: pWkrety.id,
            lineNumber: 4,
            nazwaOryginalna: 'Wkręt farmerski PIR 5,5x150 antracyt (op. 100 szt.)',
            nazwaZnormalizowana: pWkrety.canonicalName,
            kodProducentaSku: pWkrety.manufacturerSku,
            ilosc: 2000,
            jednostka: 'SZT',
            cenaNettoJedn: 1.29,
            cenaNettoJednPln: 1.29,
            wartoscNetto: 2580,
            wartoscNettoPln: 2580,
            stawkaVat: 23,
            dostepnosc: 'IN_STOCK',
            dostepnoscOpis: 'Od ręki',
            czasDostawyDni: 1,
            przeliczonoZJednostki: 'OPAK',
            wspolczynnikPrzeliczenia: 100,
            oryginalnaCenaJedn: 129.0,
          },
        ],
      },
    },
  });

  console.log(`Seed zakończony! Utworzono projekt ${project.code} z ofertą ${offer1.id} i 2 kolejnymi.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
