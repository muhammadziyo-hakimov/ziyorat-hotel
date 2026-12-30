"""Starting catalog, copied from the website's own pages (src/pages/rooms.html, spa.html, pools.html,
gym.html, dining.html). Nothing here is invented: prices stay empty because the site only shows
'000 000', and opening hours, room numbers and therapists are left for the manager to enter."""


def L(ru, en, uz):
    return {'ru': ru, 'en': en, 'uz': uz}


ROOM_TYPES = [
    ('king', 2, {
        'name': L('Делюкс с большой кроватью', 'Deluxe King', 'Katta karavotli Deluxe'),
        'desc': L('Широкая кровать с высоким мягким изголовьем, кресло и журнальный столик у окна. Рабочий стол с телевизором, мини-баром и чайником, ванная с душевой за стеклом и косметическим зеркалом.',
                  'A wide bed with a tall upholstered headboard, an armchair and a coffee table by the window. A desk with a TV, minibar and kettle, and a bathroom with a glass shower and a vanity mirror.',
                  'Baland yumshoq bosh qismli keng karavot, deraza yonida kreslo va jurnal stolchasi. Televizor, mini-bar va choynakli ish stoli, shisha dushli va kosmetik oynali hammomxona.'),
        'photo': 'assets/img/dlx-2-s.webp',
        'amenities': [L('Телевизор', 'TV', 'Televizor'), L('Мини-бар', 'Minibar', 'Mini-bar'), L('Чайник', 'Kettle', 'Choynak'),
                      L('Рабочий стол', 'Desk', 'Ish stoli'), L('Кондиционер', 'Air conditioning', 'Konditsioner'), L('Душевая', 'Shower', 'Dush')],
        'beds': L('одна большая кровать', 'one large bed', 'bitta katta karavot'),
        'price': None}),
    ('twin', 2, {
        'name': L('Делюкс с двумя кроватями', 'Deluxe Twin', 'Ikki karavotli Deluxe'),
        'desc': L('Две отдельные кровати — удобно в деловой поездке, с другом или с ребёнком. Мягкий ковёр с узором, кресло и рабочий стол у окна.',
                  'Two separate beds, handy on a business trip, with a friend or with a child. A soft patterned rug, an armchair and a desk by the window.',
                  'Ikkita alohida karavot — ish safarida, doʻst yoki bola bilan qulay. Yumshoq naqshli gilam, kreslo va deraza yonida ish stoli.'),
        'photo': 'assets/img/twn-1-s.webp',
        'amenities': [L('Телевизор', 'TV', 'Televizor'), L('Мини-бар', 'Minibar', 'Mini-bar'), L('Чайник', 'Kettle', 'Choynak'),
                      L('Рабочий стол', 'Desk', 'Ish stoli'), L('Кондиционер', 'Air conditioning', 'Konditsioner'), L('Фен', 'Hairdryer', 'Fen')],
        'beds': L('две отдельные кровати', 'two single beds', 'ikkita alohida karavot'),
        'price': None}),
    ('suite', 2, {
        'name': L('Люкс', 'Suite', 'Lyuks'),
        'desc': L('Большая кровать с бирюзовым изголовьем, а за деревянной перегородкой — гостиная зона с диваном, креслами и столиком. Рабочий стол, телевизор и мини-кухня с раковиной и холодильником.',
                  'A large bed with a turquoise headboard and, behind a wooden divider, a living area with a sofa, armchairs and a table. A desk, a TV and a kitchenette with a sink and fridge.',
                  'Feruza bosh qismli katta karavot, yogʻoch toʻsiq ortida esa divan, kreslolar va stolchali mehmon zonasi. Ish stoli, televizor hamda rakovina va muzlatkichli mini-oshxona.'),
        'photo': 'assets/img/lux-1-s.webp',
        'amenities': [L('Гостиная зона', 'Living area', 'Mehmon zonasi'), L('Телевизор', 'TV', 'Televizor'), L('Мини-бар', 'Minibar', 'Mini-bar'),
                      L('Чайник', 'Kettle', 'Choynak'), L('Кондиционер', 'Air conditioning', 'Konditsioner'), L('Душевая', 'Shower', 'Dush')],
        'beds': L('спальня и гостиная зона', 'bedroom and living area', 'yotoqxona va mehmon zonasi'),
        'price': None}),
]

SAUNA, FOAM, SCRUB, WRAP, TEA = L('Сауна', 'Sauna', 'Sauna'), L('Пенный массаж', 'Foam massage', 'Koʻpikli massaj'), L('Скраб', 'Scrub', 'Skrab'), \
    L('Обёртывание', 'Body wrap', 'Oʻrama'), L('Чай', 'Tea', 'Choy')
PEEL, MASK, HERB = L('Турецкий пилинг', 'Turkish peeling', 'Turkcha piling'), L('Маска', 'Mask', 'Niqob'), L('Фиточай', 'Herbal tea', 'Giyohli choy')
CREAM = L('Крем с жасмином и иланг-илангом.', 'Jasmine and ylang-ylang cream.', 'Yasmin va ilang-ilang kremi.')


def desc(steps=(), text=None):
    out = {}
    for l in ('ru', 'en', 'uz'):
        parts = []
        if steps:
            parts.append(' → '.join(s[l] for s in steps) + '.')
        if text:
            parts.append(text[l])
        out[l] = ' '.join(parts)
    return out


# (code, category, minutes, therapists needed, name, description)
TREATMENTS = [
    ('back-30', 'massage', 30, 1, L('Массаж спины', 'Back massage', 'Orqa massaji'), None),
    ('legs-30', 'massage', 30, 1, L('Массаж ног', 'Leg massage', 'Oyoq massaji'), None),
    ('head-30', 'massage', 30, 1, L('Массаж головы', 'Head massage', 'Bosh massaji'), None),
    ('classic-60', 'massage', 60, 1, L('Классический массаж', 'Classic massage', 'Klassik massaj'), None),
    ('classic-cream-60', 'massage', 60, 1, L('Классический массаж с кремом', 'Classic massage with cream', 'Kremli klassik massaj'), desc(text=CREAM)),
    ('classic-cream-90', 'massage', 90, 1, L('Классический массаж с кремом', 'Classic massage with cream', 'Kremli klassik massaj'), desc(text=CREAM)),
    ('wellness-60', 'massage', 60, 1, L('Оздоровительный массаж', 'Wellness massage', 'Sogʻlomlashtiruvchi massaj'), desc(text=CREAM)),
    ('wellness-90', 'massage', 90, 1, L('Оздоровительный массаж', 'Wellness massage', 'Sogʻlomlashtiruvchi massaj'), desc(text=CREAM)),
    ('wellness-part-30', 'massage', 30, 1, L('Оздоровительный массаж спины или ног', 'Wellness massage, back or legs', 'Sogʻlomlashtiruvchi massaj: orqa yoki oyoq'), None),
    ('antistress-60', 'massage', 60, 1, L('Массаж «Антистресс»', 'Anti-stress massage', '«Antistress» massaji'), None),
    ('aroma-60', 'massage', 60, 1, L('Аромамассаж', 'Aroma massage', 'Aromamassaj'), None),
    ('deep-60', 'massage', 60, 1, L('Комплексно-силовой массаж', 'Deep tissue massage', 'Kompleks-kuchli massaj'), None),
    ('lomi-90', 'massage', 90, 1, L('Ломи-Ломи', 'Lomi Lomi', 'Lomi-Lomi'), None),
    ('bali-90', 'massage', 90, 1, L('Традиционный балийский массаж', 'Traditional Balinese massage', 'Anʼanaviy bali massaji'), None),
    ('stone-90', 'massage', 90, 1, L('Стоунтерапия', 'Stone therapy', 'Tosh terapiyasi'), None),
    ('scrub-pomegranate', 'scrub', 80, 1, L('Гранатовый скраб', 'Pomegranate scrub', 'Anorli skrab'), desc((SAUNA, FOAM, SCRUB), L(
        'Увлажняет, улучшает упругость кожи, насыщает её кислородом; содержит витамины A, C и E.', 'Moisturises, improves skin firmness and oxygenates it; contains vitamins A, C and E.',
        'Namlaydi, teri tarangligini yaxshilaydi, uni kislorod bilan toʻyintiradi; A, C va E vitaminlarini oʻz ichiga oladi.'))),
    ('scrub-lavender', 'scrub', 80, 1, L('Лавандовый скраб', 'Lavender scrub', 'Lavandali skrab'), desc((SAUNA, FOAM, SCRUB), L(
        'Успокаивает, смягчает, увлажняет и восстанавливает кожу.', 'Calms, softens, moisturises and restores the skin.', 'Terini tinchlantiradi, yumshatadi, namlaydi va tiklaydi.'))),
    ('scrub-bamboo', 'scrub', 80, 1, L('Бамбуковый скраб с экстрактом зелёного чая', 'Bamboo scrub with green tea extract', 'Yashil choy ekstraktli bambuk skrab'), desc((SAUNA, FOAM, SCRUB), L(
        'Повышает тонус, эластичность и упругость кожи.', 'Boosts skin tone, elasticity and firmness.', 'Teri tonusi, elastikligi va tarangligini oshiradi.'))),
    ('scrub-marzipan', 'scrub', 80, 1, L('Марципановый скраб с горьким миндалём', 'Marzipan scrub with bitter almond', 'Achchiq bodomli marsipan skrab'), desc((SAUNA, FOAM, SCRUB), L(
        'Тростниковый сахар глубоко питает кожу, увлажняет и возвращает ей упругость.', 'Cane sugar deeply nourishes the skin, moisturises it and restores its firmness.',
        'Qamish shakari terini chuqur oziqlantiradi, namlaydi va tarangligini qaytaradi.'))),
    ('scrub-thai-salt', 'scrub', 80, 1, L('«Тайское вдохновение»: солевой скраб', '“Thai Inspiration”: salt scrub', '«Tay ilhomi»: tuzli skrab'), desc(
        (SAUNA, FOAM, L('Скраб: зелёный кофе, лемонграсс, вербена', 'Scrub: green coffee, lemongrass, verbena', 'Skrab: yashil qahva, limonoʻt, verbena')),
        L('Питает и увлажняет кожу, улучшает качество сна.', 'Nourishes and moisturises the skin and improves sleep.', 'Terini oziqlantiradi va namlaydi, uyqu sifatini yaxshilaydi.'))),
    ('scrub-thai-sugar', 'scrub', 80, 1, L('«Тайское вдохновение»: сахарный скраб', '“Thai Inspiration”: sugar scrub', '«Tay ilhomi»: shakarli skrab'), desc(
        (SAUNA, FOAM, L('Скраб: жасмин, иланг-иланг, плюмерия', 'Scrub: jasmine, ylang-ylang, plumeria', 'Skrab: yasmin, ilang-ilang, plumeriya')),
        L('Снимает усталость, придаёт коже упругость и эластичность.', 'Relieves tiredness and gives the skin firmness and elasticity.', 'Charchoqni oladi, teriga taranglik va elastiklik beradi.'))),
    ('wrap-marzipan', 'wrap', 80, 1, L('Марципановое обёртывание', 'Marzipan body wrap', 'Marsipanli oʻrama'), desc((SAUNA, SCRUB, WRAP, TEA), L(
        'Миндаль, абрикос, облепиха. Косметика Spaquatoria.', 'Almond, apricot, sea buckthorn. Spaquatoria cosmetics.', 'Bodom, oʻrik, chakanda. Spaquatoria kosmetikasi.'))),
    ('wrap-linen', 'wrap', 80, 1, L('Льняное обёртывание', 'Linen body wrap', 'Zigʻirli oʻrama'), desc((SAUNA, SCRUB, WRAP, TEA), L(
        'Льняное семя, чёрный тмин, кембрийская глина. Косметика Spaquatoria.', 'Flaxseed, black cumin, Cambrian clay. Spaquatoria cosmetics.',
        'Zigʻir urugʻi, qora sedana, kembriy loyi. Spaquatoria kosmetikasi.'))),
    ('prog-detox', 'programme', 140, 1, L('Программа «Детокс»', '“Detox” programme', '«Detoks» dasturi'), desc(
        (SAUNA, FOAM, L('Бамбуковый скраб', 'Bamboo scrub', 'Bambuk skrab'), L('Массаж с иланг-илангом', 'Ylang-ylang massage', 'Ilang-ilangli massaj'),
         L('Гранатовая маска-обёртывание', 'Pomegranate wrap mask', 'Anorli oʻrama-niqob'), HERB),
        L('Germaine de Capuccini. Мощный антиоксидантный уход: выводит токсины, придаёт коже эластичность, упругость, увлажнение и питание.',
          'Germaine de Capuccini. A powerful antioxidant treatment: draws out toxins and gives the skin elasticity, firmness, moisture and nourishment.',
          'Germaine de Capuccini. Kuchli antioksidant parvarish: toksinlarni chiqaradi, teriga elastiklik, taranglik, namlik va oziq beradi.'))),
    ('prog-pomegranate-glow', 'programme', 150, 1, L('«Гранатовое сияние»', '“Pomegranate Glow”', '«Anor jilosi»'), desc(
        (SAUNA, FOAM, L('Гранатовый скраб', 'Pomegranate scrub', 'Anorli skrab'), PEEL, L('Массаж с жасмином', 'Jasmine massage', 'Yasminli massaj'),
         L('Гранатовая маска-обёртывание', 'Pomegranate wrap mask', 'Anorli oʻrama-niqob'), HERB),
        L('Germaine de Capuccini. Успокаивает и действует как сильный антиоксидант благодаря витаминам C, A и E.',
          'Germaine de Capuccini. Soothing, and a strong antioxidant thanks to vitamins C, A and E.',
          'Germaine de Capuccini. Tinchlantiradi va C, A, E vitaminlari tufayli kuchli antioksidant taʼsir koʻrsatadi.'))),
    ('prog-provence', 'programme', 140, 1, L('«Ароматы Прованса»', '“Scents of Provence”', '«Provans ifori»'), desc(
        (SAUNA, FOAM, L('Лавандовый скраб', 'Lavender scrub', 'Lavandali skrab'), L('Массаж с лавандовым маслом', 'Lavender oil massage', 'Lavanda moyli massaj'),
         L('Лавандовое обёртывание', 'Lavender wrap', 'Lavandali oʻrama'), HERB),
        L('Germaine de Capuccini. Эфирное масло лаванды успокаивает и смягчает.', 'Germaine de Capuccini. Lavender essential oil calms and soothes.',
          'Germaine de Capuccini. Lavanda efir moyi tinchlantiradi va yumshatadi.'))),
    ('prog-thai', 'programme', 100, 1, L('«Тайское вдохновение»', '“Thai Inspiration”', '«Tay ilhomi»'), desc(
        (SAUNA, FOAM, L('Солевой скраб с лемонграссом', 'Salt scrub with lemongrass', 'Limonoʻtli tuzli skrab'),
         L('Массаж с кремом из зелёного кофе', 'Green coffee cream massage', 'Yashil qahva kremli massaj')),
        L('Spaquatoria. Тонизирующая процедура: снимает усталость, придаёт коже эластичность и упругость.',
          'Spaquatoria. A toning treatment: relieves tiredness and gives the skin elasticity and firmness.',
          'Spaquatoria. Tetiklashtiruvchi muolaja: charchoqni oladi, teriga elastiklik va taranglik beradi.'))),
    ('prog-relax-body', 'programme', 100, 1, L('Расслабляющий и омолаживающий уход для тела', 'Relaxing and rejuvenating body treatment',
                                              'Tana uchun tinchlantiruvchi va yoshartiruvchi parvarish'), desc(
        (SAUNA, PEEL, FOAM, L('Массаж с жасмином и иланг-илангом', 'Jasmine and ylang-ylang massage', 'Yasmin va ilang-ilangli massaj')))),
    ('prog-marzipan-caprice', 'programme', 120, 1, L('«Марципановый каприз»', '“Marzipan Caprice”', '«Marsipan injiqligi»'), desc(
        (SAUNA, FOAM, L('Гранатовый скраб', 'Pomegranate scrub', 'Anorli skrab'), L('Массаж с жасмином', 'Jasmine massage', 'Yasminli massaj'),
         L('Гранатовая маска-обёртывание', 'Pomegranate wrap mask', 'Anorli oʻrama-niqob'), HERB),
        L('Помогает при сухости кожи, улучшает упругость, разглаживает и восстанавливает.', 'Helps with dry skin, improves firmness, smooths and restores.',
          'Quruq teriga yordam beradi, tarangligini yaxshilaydi, silliqlaydi va tiklaydi.'))),
    ('prog-for-two', 'programme', 120, 2, L('Spa-программа для двоих', 'Spa programme for two', 'Ikki kishilik spa-dastur'), desc(
        (L('Хаммам', 'Hammam', 'Hammom'), PEEL, FOAM, L('Массаж ног с иланг-илангом', 'Ylang-ylang foot massage', 'Ilang-ilangli oyoq massaji'),
         L('Маска для лица', 'Face mask', 'Yuz niqobi'), L('Турецкий чай', 'Turkish tea', 'Turk choyi')))),
    ('turk-classic', 'turkish', 80, 1, L('Классический турецкий ритуал', 'Classic Turkish ritual', 'Klassik turkcha marosim'), desc((SAUNA, PEEL, FOAM, MASK))),
    ('turk-scrub-sq', 'turkish', 90, 1, L('Турецкий ритуал со скрабом (Spaquatoria)', 'Turkish ritual with scrub (Spaquatoria)', 'Skrabli turkcha marosim (Spaquatoria)'),
     desc((SAUNA, PEEL, FOAM, L('Скрабирование', 'Scrub', 'Skrablash'), MASK))),
    ('turk-scrub-gdc', 'turkish', 90, 1, L('Турецкий ритуал со скрабом (Germaine de Capuccini)', 'Turkish ritual with scrub (Germaine de Capuccini)',
                                           'Skrabli turkcha marosim (Germaine de Capuccini)'), desc((SAUNA, PEEL, FOAM, L('Скрабирование', 'Scrub', 'Skrablash'), MASK))),
]

# room kind a treatment needs: massages in a massage room, everything with foam/peeling in the hammam
ROOM_KIND = {'massage': 'massage', 'scrub': 'hammam', 'wrap': 'hammam', 'programme': 'hammam', 'turkish': 'hammam'}

# (code, kind, mode, name). Modes are a starting point: the manager sets the real rules and capacities.
FACILITIES = [
    ('spa', 'spa', 'none', L('Спа-центр', 'Spa', 'Spa markazi')),
    ('indoor-pool', 'amenity', 'open', L('Крытый бассейн', 'Indoor pool', 'Yopiq basseyn')),
    ('outdoor-pool', 'amenity', 'open', L('Открытый бассейн', 'Outdoor pool', 'Ochiq basseyn')),
    ('gym', 'amenity', 'open', L('Фитнес-зал', 'Gym', 'Fitnes zali')),
    ('sauna', 'amenity', 'open', L('Финская сауна', 'Finnish sauna', 'Fin saunasi')),
    ('breakfast', 'dining', 'none', L('Завтрак', 'Breakfast', 'Nonushta')),
    ('lunch', 'dining', 'none', L('Обед', 'Lunch', 'Tushlik')),
    ('dinner', 'dining', 'none', L('Ужин', 'Dinner', 'Kechki ovqat')),
]

POLICIES = {
    'rooms': L('Оплата на сайте не нужна. Изменить или отменить бронь можно по личной ссылке из подтверждения до указанного там срока; позже — по телефону +998 90 633 89 00.',
               'No payment is taken online. You can change or cancel the booking with the private link in your confirmation until the deadline shown there; after that, please call +998 90 633 89 00.',
               'Saytda toʻlov olinmaydi. Bronni tasdiqnomadagi shaxsiy havola orqali u yerda koʻrsatilgan muddatgacha oʻzgartirish yoki bekor qilish mumkin; keyin — +998 90 633 89 00 telefoni orqali.'),
    'spa': L('Оплата на сайте не нужна. Перенести или отменить запись можно по личной ссылке из подтверждения до указанного там срока; позже — по телефону +998 90 633 89 00.',
             'No payment is taken online. You can move or cancel the appointment with the private link in your confirmation until the deadline shown there; after that, please call +998 90 633 89 00.',
             'Saytda toʻlov olinmaydi. Yozuvni tasdiqnomadagi shaxsiy havola orqali u yerda koʻrsatilgan muddatgacha koʻchirish yoki bekor qilish mumkin; keyin — +998 90 633 89 00 telefoni orqali.'),
}
