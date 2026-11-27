import { z } from 'zod';

/**
 * Zod schema odpowiadający 1:1 ścisłemu JSON Schema dla LLM Structured Outputs.
 * Zapewnia pełne bezpieczeństwo typów oraz walidację odpowiedzi modelu AI.
 */
export const ExtractedOfferItemSchema = z.object({
  nazwa_oryginalna: z.string().min(1),
  nazwa_znormalizowana: z.string().min(1),
  kod_producenta_sku: z.string().nullable(),
  ilosc: z.number().positive(),
  jednostka: z.enum(['szt.', 'm2', 'mb', 'kg', 'kpl.', 'l', 'opak.']),
  cena_netto_jedn: z.number().nonnegative(),
  wartosc_netto: z.number().nonnegative(),
  stawka_vat: z.number().min(0).max(100),
  dostepnosc: z.enum(['dostepny', 'mala_ilosc', 'na_zamowienie', 'brak', 'nieznana']),
  dostepnosc_opis: z.string().nullable(),
  czas_dostawy_dni: z.number().int().nonnegative().nullable(),
  wymiary_lub_opakowanie: z
    .object({
      powierzchnia_m2_w_opakowaniu: z.number().positive().nullable(),
      dlugosc_mb_w_sztuce: z.number().positive().nullable(),
      sztuk_w_opakowaniu: z.number().positive().nullable(),
    })
    .nullable(),
  pewnosc_ekstrakcji: z.number().min(0).max(1),
  uwagi_parsowania: z.string().nullable(),
});

export const ExtractedOfferSchema = z.object({
  dostawca_nazwa: z.string().min(1),
  dostawca_nip: z.string().nullable(),
  dostawca_email: z.string().nullable(),
  numer_oferty: z.string().nullable(),
  data_oferty: z.string().nullable(), // YYYY-MM-DD
  waznosc_oferty: z.string().nullable(), // YYYY-MM-DD
  waluta: z.enum(['PLN', 'EUR', 'USD', 'GBP']),
  warunki_dostawy: z.string().nullable(),
  termin_realizacji_dni: z.number().int().nonnegative().nullable(),
  warunki_platnosci: z.string().nullable(),
  pewnosc_calosci: z.number().min(0).max(1),
  pozycje: z.array(ExtractedOfferItemSchema),
});

export type ExtractedOffer = z.infer<typeof ExtractedOfferSchema>;
export type ExtractedOfferItem = z.infer<typeof ExtractedOfferItemSchema>;

/**
 * Ścisły JSON Schema (strict: true) dla OpenAI Structured Outputs (`response_format`).
 * Wszystkie obiekty wymagają `additionalProperties: false` oraz kompletnej listy `required`.
 */
export const OFFER_EXTRACTION_JSON_SCHEMA = {
  name: 'ofertomat_offer_extraction',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'dostawca_nazwa',
      'dostawca_nip',
      'dostawca_email',
      'numer_oferty',
      'data_oferty',
      'waznosc_oferty',
      'waluta',
      'warunki_dostawy',
      'termin_realizacji_dni',
      'warunki_platnosci',
      'pewnosc_calosci',
      'pozycje',
    ],
    properties: {
      dostawca_nazwa: {
        type: 'string',
        description: 'Pełna lub handlowa nazwa dostawcy / hurtowni wyciągnięta z nagłówka, stopki lub treści maila.',
      },
      dostawca_nip: {
        type: ['string', 'null'],
        description: 'NIP dostawcy bez myślników (np. 5213456789) lub null jeśli brak.',
      },
      dostawca_email: {
        type: ['string', 'null'],
        description: 'Adres e-mail handlowca/dostawcy lub null.',
      },
      numer_oferty: {
        type: ['string', 'null'],
        description: 'Numer oferty / wyceny dostawcy (np. OF/2026/114).',
      },
      data_oferty: {
        type: ['string', 'null'],
        description: 'Data wystawienia oferty w formacie YYYY-MM-DD lub null.',
      },
      waznosc_oferty: {
        type: ['string', 'null'],
        description: 'Data ważności oferty w formacie YYYY-MM-DD lub null.',
      },
      waluta: {
        type: 'string',
        enum: ['PLN', 'EUR', 'USD', 'GBP'],
        description: 'Główna waluta oferty. Domyślnie PLN jeśli kwoty w zł.',
      },
      warunki_dostawy: {
        type: ['string', 'null'],
        description: 'Warunki dostawy (np. DAP budowa, odbiór własny, koszt transportu 400 zł netto).',
      },
      termin_realizacji_dni: {
        type: ['integer', 'null'],
        description: 'Szacowany ogólny termin realizacji w dniach roboczych (liczba całkowita).',
      },
      warunki_platnosci: {
        type: ['string', 'null'],
        description: 'Warunki płatności (np. Przelew 14 dni, przedpłata 100%).',
      },
      pewnosc_calosci: {
        type: 'number',
        description: 'Ocena pewności ekstrakcji całego dokumentu w zakresie 0.0 - 1.0.',
      },
      pozycje: {
        type: 'array',
        description: 'Lista wszystkich pozycji towarowych i usługowych z oferty.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'nazwa_oryginalna',
            'nazwa_znormalizowana',
            'kod_producenta_sku',
            'ilosc',
            'jednostka',
            'cena_netto_jedn',
            'wartosc_netto',
            'stawka_vat',
            'dostepnosc',
            'dostepnosc_opis',
            'czas_dostawy_dni',
            'wymiary_lub_opakowanie',
            'pewnosc_ekstrakcji',
            'uwagi_parsowania',
          ],
          properties: {
            nazwa_oryginalna: {
              type: 'string',
              description: 'Dokładna nazwa pozycji przepisana z dokumentu dostawcy.',
            },
            nazwa_znormalizowana: {
              type: 'string',
              description:
                'Ujednolicona nazwa techniczna w formacie: [Typ produktu] [Kluczowe parametry w mm] [Kolor RAL jeśli jest], np. "Płyta warstwowa PIR 100mm RAL7016". Zamieniaj cm na mm (10cm -> 100mm), antracyt -> RAL7016.',
            },
            kod_producenta_sku: {
              type: ['string', 'null'],
              description: 'Kod produktu, indeks producenta, SKU lub EAN jeśli obecny.',
            },
            ilosc: {
              type: 'number',
              description: 'Ilość pozycji jako liczba dodatnia.',
            },
            jednostka: {
              type: 'string',
              enum: ['szt.', 'm2', 'mb', 'kg', 'kpl.', 'l', 'opak.'],
              description: 'Znormalizowana jednostka miary.',
            },
            cena_netto_jedn: {
              type: 'number',
              description: 'Cena jednostkowa netto w walucie oferty (po uwzględnieniu rabatu jeśli podano cenę po rabacie).',
            },
            wartosc_netto: {
              type: 'number',
              description: 'Wartość netto pozycji (ilosc * cena_netto_jedn).',
            },
            stawka_vat: {
              type: 'number',
              description: 'Stawka VAT w procentach (np. 23, 8, 0). Domyślnie 23 dla Polski.',
            },
            dostepnosc: {
              type: 'string',
              enum: ['dostepny', 'mala_ilosc', 'na_zamowienie', 'brak', 'nieznana'],
              description: 'Status dostępności magazynowej pozycji.',
            },
            dostepnosc_opis: {
              type: ['string', 'null'],
              description: 'Oryginalny opis dostępności / terminu z oferty (np. "od ręki", "2-3 tyg.").',
            },
            czas_dostawy_dni: {
              type: ['integer', 'null'],
              description: 'Termin dostawy tej konkretnej pozycji w dniach roboczych.',
            },
            wymiary_lub_opakowanie: {
              type: ['object', 'null'],
              additionalProperties: false,
              required: ['powierzchnia_m2_w_opakowaniu', 'dlugosc_mb_w_sztuce', 'sztuk_w_opakowaniu'],
              properties: {
                powierzchnia_m2_w_opakowaniu: {
                  type: ['number', 'null'],
                  description: 'Jeśli cena jest za paczkę/opakowanie, ile m2 zawiera 1 opakowanie (np. 3.6).',
                },
                dlugosc_mb_w_sztuce: {
                  type: ['number', 'null'],
                  description: 'Jeśli cena jest za sztukę/sztangę, jaka jest długość 1 sztuki w mb (np. 6.0).',
                },
                sztuk_w_opakowaniu: {
                  type: ['number', 'null'],
                  description: 'Ile sztuk zawiera 1 opakowanie/karton (np. 100).',
                },
              },
            },
            pewnosc_ekstrakcji: {
              type: 'number',
              description: 'Pewność poprawności ekstrakcji pozycji 0.0 - 1.0.',
            },
            uwagi_parsowania: {
              type: ['string', 'null'],
              description: 'Ewentualne ostrzeżenia (np. brak ceny jednostkowej, niejednoznaczna jednostka, przeliczono z brutto).',
            },
          },
        },
      },
    },
  },
} as const;
