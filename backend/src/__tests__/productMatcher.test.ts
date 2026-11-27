import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalKey,
  mapAvailabilityToEnum,
  mapUnitToEnum,
  normalizeItemUnits,
} from '../services/productMatcher.js';
import type { ExtractedOfferItem } from '../schemas/extraction.schema.js';

describe('productMatcher — normalization & unit conversion', () => {
  it('normalizes equivalent Polish B2B product descriptions to the same canonical key', () => {
    const keyA = buildCanonicalKey('Płyta warstwowa PIR 100mm RAL7016');
    const keyB = buildCanonicalKey('Panel ścienny 10cm antracyt');
    assert.equal(keyA, keyB);
  });

  it('distinguishes different technical thicknesses (100mm vs 120mm)', () => {
    const key100 = buildCanonicalKey('Płyta warstwowa PIR 100mm RAL7016');
    const key120 = buildCanonicalKey('Płyta warstwowa PIR 120mm RAL7016');
    assert.notEqual(key100, key120);
  });

  it('converts package pricing (OPAK) into per-m2 pricing using detected pack area', () => {
    const item: ExtractedOfferItem = {
      nazwa_oryginalna: 'Wełna fasadowa 150mm (paczka 3,6 m2)',
      nazwa_znormalizowana: 'Wełna mineralna fasadowa 150mm',
      kod_producenta_sku: 'WM-150',
      ilosc: 100,
      jednostka: 'opak.',
      cena_netto_jedn: 230.4,
      wartosc_netto: 23040,
      stawka_vat: 23,
      dostepnosc: 'dostepny',
      dostepnosc_opis: 'Od ręki',
      czas_dostawy_dni: 2,
      wymiary_lub_opakowanie: {
        powierzchnia_m2_w_opakowaniu: 3.6,
        dlugosc_mb_w_sztuce: null,
        sztuk_w_opakowaniu: null,
      },
      pewnosc_ekstrakcji: 0.96,
      uwagi_parsowania: null,
    };

    const result = normalizeItemUnits(item);
    assert.equal(result.targetUnit, 'M2');
    assert.equal(result.normalizedQuantity, 360);
    assert.equal(result.normalizedUnitPrice, 64);
    assert.equal(result.convertedFromUnit, 'OPAK');
    assert.equal(result.conversionFactor, 3.6);
  });

  it('converts box-of-screws pricing (OPAK) into per-piece pricing (SZT)', () => {
    const item: ExtractedOfferItem = {
      nazwa_oryginalna: 'Wkręty PIR 5,5x150 (op. 100 szt.)',
      nazwa_znormalizowana: 'Wkręt samowiercący PIR 5,5x150',
      kod_producenta_sku: 'WKR-55150',
      ilosc: 20,
      jednostka: 'opak.',
      cena_netto_jedn: 129,
      wartosc_netto: 2580,
      stawka_vat: 23,
      dostepnosc: 'dostepny',
      dostepnosc_opis: null,
      czas_dostawy_dni: 1,
      wymiary_lub_opakowanie: {
        powierzchnia_m2_w_opakowaniu: null,
        dlugosc_mb_w_sztuce: null,
        sztuk_w_opakowaniu: 100,
      },
      pewnosc_ekstrakcji: 0.95,
      uwagi_parsowania: null,
    };

    const result = normalizeItemUnits(item);
    assert.equal(result.targetUnit, 'SZT');
    assert.equal(result.normalizedQuantity, 2000);
    assert.equal(result.normalizedUnitPrice, 1.29);
  });

  it('maps units and availability enums accurately', () => {
    assert.equal(mapUnitToEnum('m2'), 'M2');
    assert.equal(mapUnitToEnum('kpl.'), 'KPL');
    assert.equal(mapAvailabilityToEnum('dostepny'), 'IN_STOCK');
    assert.equal(mapAvailabilityToEnum('brak'), 'OUT_OF_STOCK');
    assert.equal(mapAvailabilityToEnum('na_zamowienie'), 'ON_ORDER');
  });
});
