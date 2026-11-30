-- =====================================================================
-- AgriConnect AI — reference & demo catalogue data
-- NOTE: all companies/products below are FICTIONAL demo sponsors.
-- =====================================================================

-- 22 languages of the Eighth Schedule + English
insert into public.languages (code, name_en, native_name, script, rtl, scheduled, sort_order) values
  ('en',  'English',   'English',     'Latin',        false, false, 0),
  ('hi',  'Hindi',     'हिन्दी',        'Devanagari',   false, true, 1),
  ('kn',  'Kannada',   'ಕನ್ನಡ',        'Kannada',      false, true, 2),
  ('ta',  'Tamil',     'தமிழ்',        'Tamil',        false, true, 3),
  ('te',  'Telugu',    'తెలుగు',       'Telugu',       false, true, 4),
  ('ml',  'Malayalam', 'മലയാളം',      'Malayalam',    false, true, 5),
  ('mr',  'Marathi',   'मराठी',        'Devanagari',   false, true, 6),
  ('gu',  'Gujarati',  'ગુજરાતી',      'Gujarati',     false, true, 7),
  ('pa',  'Punjabi',   'ਪੰਜਾਬੀ',       'Gurmukhi',     false, true, 8),
  ('bn',  'Bengali',   'বাংলা',        'Bengali',      false, true, 9),
  ('or',  'Odia',      'ଓଡ଼ିଆ',        'Odia',         false, true, 10),
  ('as',  'Assamese',  'অসমীয়া',      'Bengali',      false, true, 11),
  ('ur',  'Urdu',      'اردو',        'Perso-Arabic', true,  true, 12),
  ('ks',  'Kashmiri',  'کٲشُر',        'Perso-Arabic', true,  true, 13),
  ('sd',  'Sindhi',    'سنڌي',        'Perso-Arabic', true,  true, 14),
  ('ne',  'Nepali',    'नेपाली',       'Devanagari',   false, true, 15),
  ('gom', 'Konkani',   'कोंकणी',       'Devanagari',   false, true, 16),
  ('mai', 'Maithili',  'मैथिली',       'Devanagari',   false, true, 17),
  ('doi', 'Dogri',     'डोगरी',        'Devanagari',   false, true, 18),
  ('brx', 'Bodo',      'बड़ो',          'Devanagari',   false, true, 19),
  ('sat', 'Santali',   'ᱥᱟᱱᱛᱟᱲᱤ',      'Ol Chiki',     false, true, 20),
  ('mni', 'Manipuri',  'ꯃꯤꯇꯩꯂꯣꯟ',     'Meetei Mayek', false, true, 21),
  ('sa',  'Sanskrit',  'संस्कृतम्',     'Devanagari',   false, true, 22);

insert into public.crops (id, name_en, category, default_unit) values
  ('rice',         'Rice (Paddy)',      'cereal',     'quintal'),
  ('wheat',        'Wheat',             'cereal',     'quintal'),
  ('maize',        'Maize',             'cereal',     'quintal'),
  ('ragi',         'Ragi (Finger Millet)', 'cereal',  'quintal'),
  ('jowar',        'Jowar (Sorghum)',   'cereal',     'quintal'),
  ('tomato',       'Tomato',            'vegetable',  'quintal'),
  ('onion',        'Onion',             'vegetable',  'quintal'),
  ('potato',       'Potato',            'vegetable',  'quintal'),
  ('green_chilli', 'Green Chilli',      'vegetable',  'quintal'),
  ('cabbage',      'Cabbage',           'vegetable',  'quintal'),
  ('dry_chilli',   'Dry Red Chilli',    'spice',      'quintal'),
  ('turmeric',     'Turmeric',          'spice',      'quintal'),
  ('pepper',       'Black Pepper',      'spice',      'quintal'),
  ('cotton',       'Cotton',            'cash',       'quintal'),
  ('sugarcane',    'Sugarcane',         'cash',       'tonne'),
  ('arecanut',     'Arecanut',          'plantation', 'quintal'),
  ('coconut',      'Coconut',           'plantation', 'quintal'),
  ('coffee',       'Coffee',            'plantation', 'quintal'),
  ('groundnut',    'Groundnut',         'oilseed',    'quintal'),
  ('soybean',      'Soybean',           'oilseed',    'quintal'),
  ('sunflower',    'Sunflower',         'oilseed',    'quintal'),
  ('tur',          'Tur (Red Gram)',    'pulse',      'quintal'),
  ('moong',        'Moong (Green Gram)', 'pulse',     'quintal'),
  ('banana',       'Banana',            'fruit',      'quintal'),
  ('mango',        'Mango',             'fruit',      'quintal');

insert into public.markets (name, state, district, lat, lng) values
  ('Shivamogga APMC',        'Karnataka',      'Shivamogga',       13.9299, 75.5681),
  ('Davangere APMC',         'Karnataka',      'Davangere',        14.4644, 75.9218),
  ('Hubballi APMC',          'Karnataka',      'Dharwad',          15.3647, 75.1240),
  ('Bengaluru Yeshwanthpur', 'Karnataka',      'Bengaluru Urban',  13.0280, 77.5409),
  ('Mysuru APMC',            'Karnataka',      'Mysuru',           12.2958, 76.6394),
  ('Kolar APMC',             'Karnataka',      'Kolar',            13.1367, 78.1292),
  ('Belagavi APMC',          'Karnataka',      'Belagavi',         15.8497, 74.4977),
  ('Chitradurga APMC',       'Karnataka',      'Chitradurga',      14.2251, 76.3980),
  ('Hassan APMC',            'Karnataka',      'Hassan',           13.0072, 76.0962),
  ('Raichur APMC',           'Karnataka',      'Raichur',          16.2120, 77.3439),
  ('Sirsi APMC',             'Karnataka',      'Uttara Kannada',   14.6195, 74.8354),
  ('Lasalgaon APMC',         'Maharashtra',    'Nashik',           20.1500, 74.2333),
  ('Pune Gultekdi',          'Maharashtra',    'Pune',             18.4940, 73.8680),
  ('Azadpur Mandi',          'Delhi',          'North Delhi',      28.7120, 77.1760),
  ('Koyambedu Market',       'Tamil Nadu',     'Chennai',          13.0694, 80.1948),
  ('Guntur Mirchi Yard',     'Andhra Pradesh', 'Guntur',           16.3067, 80.4365),
  ('Indore Mandi',           'Madhya Pradesh', 'Indore',           22.7196, 75.8577),
  ('Bowenpally Market',      'Telangana',      'Hyderabad',        17.4710, 78.4830);

-- Module 6: how points are earned
insert into public.reward_rules (code, description, points, daily_cap, lifetime_cap) values
  ('register',           'Free registration welcome bonus',           50,  null, 1),
  ('profile_complete',   'Completed farmer profile',                  100, null, 1),
  ('listing_created',    'Listed produce for sale',                   10,  5,    null),
  ('sale_confirmed',     'Accepted a bid (sale confirmed)',           100, null, null),
  ('delivery_completed', 'Delivery completed successfully',           50,  null, null),
  ('accurate_info',      'Buyer confirmed product matched listing',   25,  null, null),
  ('daily_checkin',      'Daily check-in',                            5,   1,    null),
  ('assistant_used',     'Used the AI assistant',                     2,   5,    null);

-- Module 7: fictional sponsor companies
insert into public.companies (name, description) values
  ('GreenGrow Seeds',        'Hybrid and certified seeds for Indian conditions (demo sponsor)'),
  ('BhoomiPoshak Nutrients', 'Fertilizers, organic manure and soil nutrients (demo sponsor)'),
  ('Hala Agro Tools',        'Hand tools and sprayers for small farms (demo sponsor)'),
  ('TerraDrive Machinery',   'Power tillers, pumps and farm machinery (demo sponsor)'),
  ('AquaRoot Irrigation',    'Drip and sprinkler irrigation systems (demo sponsor)'),
  ('ShieldLeaf CropCare',    'Bio-pesticides and crop protection (demo sponsor)');

insert into public.products (company_id, name, category, description, unit_label, mrp, farmer_price, stock, suitable_crops, rating, specs)
select c.id, v.name, v.category, v.description, v.unit_label, v.mrp, v.farmer_price, v.stock, v.crops, v.rating, v.specs::jsonb
from (values
  ('GreenGrow Seeds',        'Hybrid Tomato Seeds',             'seeds',      'High-yield, virus-tolerant hybrid', '10 g packet',  450,   380,   200, array['tomato'],               4.4, '{"germination":"85%","duration_days":"120-130"}'),
  ('GreenGrow Seeds',        'Paddy Seeds (medium duration)',   'seeds',      'Certified seed, 135-140 days',      '10 kg bag',    900,   780,   150, array['rice'],                 4.2, '{"duration_days":"135-140"}'),
  ('GreenGrow Seeds',        'Hybrid Maize Seeds',              'seeds',      'Drought-tolerant hybrid maize',     '4 kg bag',     1600,  1390,  120, array['maize'],                4.5, '{"duration_days":"110"}'),
  ('GreenGrow Seeds',        'Onion Seeds (red)',               'seeds',      'Uniform bulbs, good storage life',  '500 g packet', 1200,  1020,  80,  array['onion'],                4.1, '{}'),
  ('GreenGrow Seeds',        'Ragi Seeds',                      'seeds',      'Blast-resistant finger millet',     '5 kg bag',     350,   300,   140, array['ragi'],                 4.3, '{}'),
  ('BhoomiPoshak Nutrients', 'Neem Coated Urea',                'fertilizer', '46% Nitrogen',                      '45 kg bag',    266.5, 266.5, 500, array[]::text[],            4.0, '{"N":"46%"}'),
  ('BhoomiPoshak Nutrients', 'DAP Fertilizer',                  'fertilizer', 'Di-ammonium phosphate 18:46:0',     '50 kg bag',    1350,  1350,  300, array[]::text[],            4.1, '{"NPK":"18:46:0"}'),
  ('BhoomiPoshak Nutrients', 'Organic Vermicompost',            'fertilizer', 'Improves soil health',              '25 kg bag',    400,   340,   250, array[]::text[],            4.6, '{}'),
  ('BhoomiPoshak Nutrients', 'Water Soluble NPK 19:19:19',      'fertilizer', 'For drip/foliar application',       '1 kg pack',    220,   185,   400, array[]::text[],            4.3, '{"NPK":"19:19:19"}'),
  ('BhoomiPoshak Nutrients', 'Micronutrient Mix',               'fertilizer', 'Zn, Fe, B, Mn blend',               '1 kg pack',    380,   320,   200, array[]::text[],            4.2, '{}'),
  ('ShieldLeaf CropCare',    'Neem Oil 1500 ppm',               'pesticide',  'Organic pest repellent',            '1 litre',      450,   380,   180, array[]::text[],            4.4, '{}'),
  ('ShieldLeaf CropCare',    'Trichoderma Bio-fungicide',       'pesticide',  'Controls soil-borne diseases',      '1 kg pack',    300,   250,   160, array[]::text[],            4.3, '{}'),
  ('Hala Agro Tools',        'Steel Sickle',                    'tools',      'Serrated carbon-steel blade',       '1 piece',      180,   150,   300, array[]::text[],            4.5, '{}'),
  ('Hala Agro Tools',        'Garden Hoe',                      'tools',      'Forged steel with wooden handle',   '1 piece',      450,   390,   150, array[]::text[],            4.2, '{}'),
  ('Hala Agro Tools',        'Pruning Secateurs',               'tools',      'For orchards and plantations',      '1 piece',      650,   540,   120, array['arecanut','mango','coffee'], 4.4, '{}'),
  ('Hala Agro Tools',        'Battery Knapsack Sprayer 16L',    'tools',      '12V battery, 6-8 hours run time',   '1 unit',       3200,  2750,  60,  array[]::text[],            4.6, '{"capacity":"16 L","battery":"12V 8Ah"}'),
  ('Hala Agro Tools',        'Manual Knapsack Sprayer 16L',     'tools',      'Lever-operated sprayer',            '1 unit',       1400,  1190,  90,  array[]::text[],            4.1, '{"capacity":"16 L"}'),
  ('TerraDrive Machinery',   'Mini Power Tiller 7 HP',          'equipment',  'Petrol engine, rotary tiller',      '1 unit',       95000, 86500, 10,  array[]::text[],            4.5, '{"power":"7 HP","fuel":"petrol"}'),
  ('TerraDrive Machinery',   'Brush Cutter 2-stroke',           'equipment',  'For weeding and harvesting',        '1 unit',       14500, 12900, 25,  array[]::text[],            4.3, '{"engine":"52 cc"}'),
  ('TerraDrive Machinery',   'Water Pump 1 HP',                 'equipment',  'Monoblock pump for irrigation',     '1 unit',       6800,  5990,  40,  array[]::text[],            4.2, '{"power":"1 HP"}'),
  ('TerraDrive Machinery',   'Chaff Cutter',                    'equipment',  'Electric fodder cutter',            '1 unit',       18000, 16200, 15,  array[]::text[],            4.4, '{"motor":"2 HP"}'),
  ('AquaRoot Irrigation',    'Drip Irrigation Kit (1 acre)',    'irrigation', 'Complete kit with filter & laterals','1 kit',       22000, 18500, 30,  array['tomato','banana','sugarcane','arecanut'], 4.6, '{"coverage":"1 acre"}'),
  ('AquaRoot Irrigation',    'Sprinkler Set',                   'irrigation', '10 sprinklers with fittings',       '1 set',        6500,  5600,  45,  array['groundnut','wheat','onion'], 4.3, '{}'),
  ('AquaRoot Irrigation',    'HDPE Pipe 50 m',                  'irrigation', '63 mm, 4 kg/cm2',                   '50 m roll',    2800,  2450,  70,  array[]::text[],            4.1, '{}')
) as v(company, name, category, description, unit_label, mrp, farmer_price, stock, crops, rating, specs)
join public.companies c on c.name = v.company;

-- company-sponsored offers unlocked with reward points
insert into public.offers (company_id, product_id, category, title, description, discount_percent, max_discount, points_cost, valid_to, max_redemptions)
select c.id, p.id, v.category, v.title, v.description, v.pct, v.maxd, v.pts, current_date + 180, v.maxr
from (values
  ('GreenGrow Seeds',        null,                           'seeds',      '10% off all GreenGrow seeds',       'Season sale on certified seeds',            10, 500,  100, 500),
  ('BhoomiPoshak Nutrients', null,                           'fertilizer', '8% off fertilizers',                'Includes free soil-health tips',            8,  300,  100, 1000),
  ('Hala Agro Tools',        'Battery Knapsack Sprayer 16L', null,         '12% off battery sprayer',           'Exclusive for AgriConnect farmers',         12, 500,  150, 200),
  ('TerraDrive Machinery',   'Mini Power Tiller 7 HP',       null,         '5% off Mini Power Tiller',          'Save up to Rs 5000 on a power tiller',      5,  5000, 500, 50),
  ('AquaRoot Irrigation',    'Drip Irrigation Kit (1 acre)', null,         '15% off 1-acre drip kit',           'Save water, grow more',                     15, 4000, 300, 100),
  ('ShieldLeaf CropCare',    null,                           'pesticide',  '20% off bio-inputs',                'Neem oil and bio-fungicides',               20, 300,  120, 500),
  ('Hala Agro Tools',        null,                           null,         'Welcome offer: 5% off storewide',   'For every new farmer — any product',        5,  250,  50,  null)
) as v(company, product, category, title, description, pct, maxd, pts, maxr)
join public.companies c on c.name = v.company
left join public.products p on p.name = v.product;
