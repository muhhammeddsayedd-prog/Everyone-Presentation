-- Package F (wp_f) smart cast search: the database rules equal packages/domain/src/name-search.ts on the shared cases
-- (tests/fixtures/name-search-cases.json, embedded below as a dollar-quoted literal; tests/domain/name-search.test.ts
-- fails when the two copies differ), the keys stay current through the triggers, the Library lists best matches first,
-- the cursor pages through tiers without repeats, and nobody the old matcher found is lost.
-- Disposable replica only (development/cycle12/replica-reset.sh). Synthetic people only; rolled back; the last line is
-- one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table wpf_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'WPF_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into wpf_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create temp table wpf_fixture as select $fixture${
 "$comment": "Package F: shared cases for packages/domain/src/name-search.ts and the eps.name_search_* SQL functions. Synthetic names only.",
 "normalise": [
  [
   "Mohamed",
   "mohamed"
  ],
  [
   "Muhammad",
   "muhammad"
  ],
  [
   "Mohammed",
   "mohammed"
  ],
  [
   "Mo7amed",
   "mo7amed"
  ],
  [
   "محمد",
   "محمد"
  ],
  [
   "مُحَمَّد",
   "محمد"
  ],
  [
   "MOHAMED  SALAH",
   "mohamed salah"
  ],
  [
   "Youssef",
   "youssef"
  ],
  [
   "Yusuf",
   "yusuf"
  ],
  [
   "يوسف",
   "يوسف"
  ],
  [
   "Ahmed",
   "ahmed"
  ],
  [
   "أحمد",
   "احمد"
  ],
  [
   "Ahmad",
   "ahmad"
  ],
  [
   "Abdel-Rahman",
   "abdel rahman"
  ],
  [
   "Abd El Rahman",
   "abd el rahman"
  ],
  [
   "عبد الرحمن",
   "عبد الرحمن"
  ],
  [
   "عبدالرحمن",
   "عبدالرحمن"
  ],
  [
   "Abdullah",
   "abdullah"
  ],
  [
   "عبدالله",
   "عبدالله"
  ],
  [
   "Khaled",
   "khaled"
  ],
  [
   "خالد",
   "خالد"
  ],
  [
   "Fatma",
   "fatma"
  ],
  [
   "فاطمة",
   "فاطمه"
  ],
  [
   "Ibrahim",
   "ibrahim"
  ],
  [
   "إبراهيم",
   "ابراهيم"
  ],
  [
   "Wael",
   "wael"
  ],
  [
   "وائل",
   "وايل"
  ],
  [
   "Amr",
   "amr"
  ],
  [
   "عمرو",
   "عمرو"
  ],
  [
   "José Núñez",
   "jose nunez"
  ],
  [
   "٣٤٥ ۶۷",
   "345 67"
  ],
  [
   "Elsayed",
   "elsayed"
  ],
  [
   "السيد",
   "السيد"
  ],
  [
   "Mahmoud",
   "mahmoud"
  ],
  [
   "محمود",
   "محمود"
  ],
  [
   "Mostafa",
   "mostafa"
  ],
  [
   "مصطفى",
   "مصطفي"
  ],
  [
   "Ja’far",
   "jafar"
  ],
  [
   "جعفر",
   "جعفر"
  ],
  [
   "Sherif",
   "sherif"
  ],
  [
   "شريف",
   "شريف"
  ],
  [
   "Tarek",
   "tarek"
  ],
  [
   "طارق",
   "طارق"
  ],
  [
   "Ghada",
   "ghada"
  ],
  [
   "غادة",
   "غاده"
  ],
  [
   "Gamal",
   "gamal"
  ],
  [
   "جمال",
   "جمال"
  ],
  [
   "Hossam",
   "hossam"
  ],
  [
   "حسام",
   "حسام"
  ],
  [
   "Maryam",
   "maryam"
  ],
  [
   "مريم",
   "مريم"
  ],
  [
   "Ziyad",
   "ziyad"
  ],
  [
   "زياد",
   "زياد"
  ],
  [
   "O'Brien",
   "obrien"
  ],
  [
   "ـسـارة",
   "ساره"
  ],
  [
   "Sara",
   "sara"
  ],
  [
   "سارة",
   "ساره"
  ],
  [
   "Nour El-Din",
   "nour el din"
  ],
  [
   "نور الدين",
   "نور الدين"
  ],
  [
   "Ayman",
   "ayman"
  ],
  [
   "أيمن",
   "ايمن"
  ],
  [
   "Taha",
   "taha"
  ],
  [
   "طه",
   "طه"
  ],
  [
   "Ali",
   "ali"
  ],
  [
   "علي",
   "علي"
  ],
  [
   "ﻣﺤﻤﺪ",
   "محمد"
  ],
  [
   "Abdalla",
   "abdalla"
  ],
  [
   "عبد الله",
   "عبد الله"
  ],
  [
   "Abd Allah",
   "abd allah"
  ],
  [
   "Layla",
   "layla"
  ],
  [
   "ليلى",
   "ليلي"
  ],
  [
   "Mamdouh",
   "mamdouh"
  ],
  [
   "ممدوح",
   "ممدوح"
  ]
 ],
 "tokens": [
  [
   "Mohamed",
   [
    "mohamed"
   ]
  ],
  [
   "Muhammad",
   [
    "muhammad"
   ]
  ],
  [
   "Mohammed",
   [
    "mohammed"
   ]
  ],
  [
   "Mo7amed",
   [
    "mo7amed"
   ]
  ],
  [
   "محمد",
   [
    "محمد"
   ]
  ],
  [
   "مُحَمَّد",
   [
    "محمد"
   ]
  ],
  [
   "MOHAMED  SALAH",
   [
    "mohamed",
    "salah"
   ]
  ],
  [
   "Youssef",
   [
    "youssef"
   ]
  ],
  [
   "Yusuf",
   [
    "yusuf"
   ]
  ],
  [
   "يوسف",
   [
    "يوسف"
   ]
  ],
  [
   "Ahmed",
   [
    "ahmed"
   ]
  ],
  [
   "أحمد",
   [
    "احمد"
   ]
  ],
  [
   "Ahmad",
   [
    "ahmad"
   ]
  ],
  [
   "Abdel-Rahman",
   [
    "abd",
    "rahman"
   ]
  ],
  [
   "Abd El Rahman",
   [
    "abd",
    "rahman"
   ]
  ],
  [
   "عبد الرحمن",
   [
    "عبد",
    "الرحمن"
   ]
  ],
  [
   "عبدالرحمن",
   [
    "عبد",
    "رحمن"
   ]
  ],
  [
   "Abdullah",
   [
    "abdullah"
   ]
  ],
  [
   "عبدالله",
   [
    "عبدالله"
   ]
  ],
  [
   "Khaled",
   [
    "khaled"
   ]
  ],
  [
   "خالد",
   [
    "خالد"
   ]
  ],
  [
   "Fatma",
   [
    "fatma"
   ]
  ],
  [
   "فاطمة",
   [
    "فاطمه"
   ]
  ],
  [
   "Ibrahim",
   [
    "ibrahim"
   ]
  ],
  [
   "إبراهيم",
   [
    "ابراهيم"
   ]
  ],
  [
   "Wael",
   [
    "wael"
   ]
  ],
  [
   "وائل",
   [
    "وايل"
   ]
  ],
  [
   "Amr",
   [
    "amr"
   ]
  ],
  [
   "عمرو",
   [
    "عمرو"
   ]
  ],
  [
   "José Núñez",
   [
    "jose",
    "nunez"
   ]
  ],
  [
   "٣٤٥ ۶۷",
   [
    "345",
    "67"
   ]
  ],
  [
   "Elsayed",
   [
    "elsayed"
   ]
  ],
  [
   "السيد",
   [
    "السيد"
   ]
  ],
  [
   "Mahmoud",
   [
    "mahmoud"
   ]
  ],
  [
   "محمود",
   [
    "محمود"
   ]
  ],
  [
   "Mostafa",
   [
    "mostafa"
   ]
  ],
  [
   "مصطفى",
   [
    "مصطفي"
   ]
  ],
  [
   "Ja’far",
   [
    "jafar"
   ]
  ],
  [
   "جعفر",
   [
    "جعفر"
   ]
  ],
  [
   "Sherif",
   [
    "sherif"
   ]
  ],
  [
   "شريف",
   [
    "شريف"
   ]
  ],
  [
   "Tarek",
   [
    "tarek"
   ]
  ],
  [
   "طارق",
   [
    "طارق"
   ]
  ],
  [
   "Ghada",
   [
    "ghada"
   ]
  ],
  [
   "غادة",
   [
    "غاده"
   ]
  ],
  [
   "Gamal",
   [
    "gamal"
   ]
  ],
  [
   "جمال",
   [
    "جمال"
   ]
  ],
  [
   "Hossam",
   [
    "hossam"
   ]
  ],
  [
   "حسام",
   [
    "حسام"
   ]
  ],
  [
   "Maryam",
   [
    "maryam"
   ]
  ],
  [
   "مريم",
   [
    "مريم"
   ]
  ],
  [
   "Ziyad",
   [
    "ziyad"
   ]
  ],
  [
   "زياد",
   [
    "زياد"
   ]
  ],
  [
   "O'Brien",
   [
    "obrien"
   ]
  ],
  [
   "ـسـارة",
   [
    "ساره"
   ]
  ],
  [
   "Sara",
   [
    "sara"
   ]
  ],
  [
   "سارة",
   [
    "ساره"
   ]
  ],
  [
   "Nour El-Din",
   [
    "nour",
    "din"
   ]
  ],
  [
   "نور الدين",
   [
    "نور",
    "الدين"
   ]
  ],
  [
   "Ayman",
   [
    "ayman"
   ]
  ],
  [
   "أيمن",
   [
    "ايمن"
   ]
  ],
  [
   "Taha",
   [
    "taha"
   ]
  ],
  [
   "طه",
   [
    "طه"
   ]
  ],
  [
   "Ali",
   [
    "ali"
   ]
  ],
  [
   "علي",
   [
    "علي"
   ]
  ],
  [
   "ﻣﺤﻤﺪ",
   [
    "محمد"
   ]
  ],
  [
   "Abdalla",
   [
    "abdalla"
   ]
  ],
  [
   "عبد الله",
   [
    "عبدالله"
   ]
  ],
  [
   "Abd Allah",
   [
    "abdallah"
   ]
  ],
  [
   "Layla",
   [
    "layla"
   ]
  ],
  [
   "ليلى",
   [
    "ليلي"
   ]
  ],
  [
   "Mamdouh",
   [
    "mamdouh"
   ]
  ],
  [
   "ممدوح",
   [
    "ممدوح"
   ]
  ]
 ],
 "skeletons": [
  [
   "Mohamed",
   [
    "mhmd"
   ]
  ],
  [
   "Muhammad",
   [
    "mhmd"
   ]
  ],
  [
   "Mohammed",
   [
    "mhmd"
   ]
  ],
  [
   "Mo7amed",
   [
    "mhmd"
   ]
  ],
  [
   "محمد",
   [
    "mhmd"
   ]
  ],
  [
   "مُحَمَّد",
   [
    "mhmd"
   ]
  ],
  [
   "MOHAMED  SALAH",
   [
    "mhmd",
    "sl"
   ]
  ],
  [
   "Youssef",
   [
    "ysf"
   ]
  ],
  [
   "Yusuf",
   [
    "ysf"
   ]
  ],
  [
   "يوسف",
   [
    "ysf"
   ]
  ],
  [
   "Ahmed",
   [
    "hmd"
   ]
  ],
  [
   "أحمد",
   [
    "hmd"
   ]
  ],
  [
   "Ahmad",
   [
    "hmd"
   ]
  ],
  [
   "Abdel-Rahman",
   [
    "bd",
    "rhmn"
   ]
  ],
  [
   "Abd El Rahman",
   [
    "bd",
    "rhmn"
   ]
  ],
  [
   "عبد الرحمن",
   [
    "bd",
    "rhmn"
   ]
  ],
  [
   "عبدالرحمن",
   [
    "bd",
    "rhmn"
   ]
  ],
  [
   "Abdullah",
   [
    "bdl"
   ]
  ],
  [
   "عبدالله",
   [
    "bdl"
   ]
  ],
  [
   "Khaled",
   [
    "xld"
   ]
  ],
  [
   "خالد",
   [
    "xld"
   ]
  ],
  [
   "Fatma",
   [
    "ftm"
   ]
  ],
  [
   "فاطمة",
   [
    "ftm"
   ]
  ],
  [
   "Ibrahim",
   [
    "brhm"
   ]
  ],
  [
   "إبراهيم",
   [
    "brhm"
   ]
  ],
  [
   "Wael",
   [
    "wl"
   ]
  ],
  [
   "وائل",
   [
    "wl"
   ]
  ],
  [
   "Amr",
   [
    "mr"
   ]
  ],
  [
   "عمرو",
   [
    "mr"
   ]
  ],
  [
   "José Núñez",
   [
    "js",
    "nnz"
   ]
  ],
  [
   "٣٤٥ ۶۷",
   [
    "",
    ""
   ]
  ],
  [
   "Elsayed",
   [
    "sd"
   ]
  ],
  [
   "السيد",
   [
    "sd"
   ]
  ],
  [
   "Mahmoud",
   [
    "mhmd"
   ]
  ],
  [
   "محمود",
   [
    "mhmd"
   ]
  ],
  [
   "Mostafa",
   [
    "mstf"
   ]
  ],
  [
   "مصطفى",
   [
    "mstf"
   ]
  ],
  [
   "Ja’far",
   [
    "jfr"
   ]
  ],
  [
   "جعفر",
   [
    "jfr"
   ]
  ],
  [
   "Sherif",
   [
    "srf"
   ]
  ],
  [
   "شريف",
   [
    "srf"
   ]
  ],
  [
   "Tarek",
   [
    "trk"
   ]
  ],
  [
   "طارق",
   [
    "trk"
   ]
  ],
  [
   "Ghada",
   [
    "gd"
   ]
  ],
  [
   "غادة",
   [
    "gd"
   ]
  ],
  [
   "Gamal",
   [
    "jml"
   ]
  ],
  [
   "جمال",
   [
    "jml"
   ]
  ],
  [
   "Hossam",
   [
    "hsm"
   ]
  ],
  [
   "حسام",
   [
    "hsm"
   ]
  ],
  [
   "Maryam",
   [
    "mrm"
   ]
  ],
  [
   "مريم",
   [
    "mrm"
   ]
  ],
  [
   "Ziyad",
   [
    "zd"
   ]
  ],
  [
   "زياد",
   [
    "zd"
   ]
  ],
  [
   "O'Brien",
   [
    "brn"
   ]
  ],
  [
   "ـسـارة",
   [
    "sr"
   ]
  ],
  [
   "Sara",
   [
    "sr"
   ]
  ],
  [
   "سارة",
   [
    "sr"
   ]
  ],
  [
   "Nour El-Din",
   [
    "nr",
    "dn"
   ]
  ],
  [
   "نور الدين",
   [
    "nr",
    "dn"
   ]
  ],
  [
   "Ayman",
   [
    "mn"
   ]
  ],
  [
   "أيمن",
   [
    "mn"
   ]
  ],
  [
   "Taha",
   [
    "t"
   ]
  ],
  [
   "طه",
   [
    "t"
   ]
  ],
  [
   "Ali",
   [
    "l"
   ]
  ],
  [
   "علي",
   [
    "l"
   ]
  ],
  [
   "ﻣﺤﻤﺪ",
   [
    "mhmd"
   ]
  ],
  [
   "Abdalla",
   [
    "bdl"
   ]
  ],
  [
   "عبد الله",
   [
    "bdl"
   ]
  ],
  [
   "Abd Allah",
   [
    "bdl"
   ]
  ],
  [
   "Layla",
   [
    "ll"
   ]
  ],
  [
   "ليلى",
   [
    "ll"
   ]
  ],
  [
   "Mamdouh",
   [
    "mmd"
   ]
  ],
  [
   "ممدوح",
   [
    "mmd"
   ]
  ]
 ],
 "people": [
  {
   "id": 1,
   "name": "Mohamed Salah",
   "name_ar": "محمد صلاح",
   "casting_id": "EPS-101"
  },
  {
   "id": 2,
   "name": "Youssef Ali",
   "name_ar": null,
   "casting_id": "EPS-202"
  },
  {
   "id": 3,
   "name": "Mahmoud Hassan",
   "name_ar": "محمود حسن",
   "casting_id": "ARC-0007"
  },
  {
   "id": 4,
   "name": "Abdel Rahman Khaled",
   "name_ar": null,
   "casting_id": "EPS-303"
  },
  {
   "id": 5,
   "name": "Fatma El Sayed",
   "name_ar": "فاطمة السيد",
   "casting_id": "EPS-404"
  },
  {
   "id": 6,
   "name": "Layla",
   "name_ar": "ليلى",
   "casting_id": "SYN-A4-001"
  },
  {
   "id": 7,
   "name": "Ali Omar",
   "name_ar": "علي عمر",
   "casting_id": "EPS-505"
  },
  {
   "id": 8,
   "name": "Mohd Ibrahim",
   "name_ar": null,
   "casting_id": "EPS-606"
  },
  {
   "id": 9,
   "name": "Serena Shaker",
   "name_ar": null,
   "casting_id": "EPS-707"
  },
  {
   "id": 10,
   "name": "Sarah Nabil",
   "name_ar": "سارة نبيل",
   "casting_id": "EPS-808"
  }
 ],
 "tiers": [
  {
   "q": "Mohamed Salah",
   "tiers": {
    "1": 0,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Ahmed",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Mohanmed",
   "tiers": {
    "1": 4,
    "2": null,
    "3": 4,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 4,
    "9": null,
    "10": null
   }
  },
  {
   "q": "sara",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": 1
   }
  },
  {
   "q": "سارة",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": 1
   }
  },
  {
   "q": "Sera",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": 3
   }
  },
  {
   "q": "Shak",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": 1,
    "10": null
   }
  },
  {
   "q": "Muhammad 1",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "mohamed 10",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "EPS 1",
   "tiers": {
    "1": 2,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "mohamed",
   "tiers": {
    "1": 1,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Muhammad",
   "tiers": {
    "1": 3,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "محمد",
   "tiers": {
    "1": 1,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "مُحَمَّد",
   "tiers": {
    "1": 1,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "moh",
   "tiers": {
    "1": 1,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 1,
    "9": null,
    "10": null
   }
  },
  {
   "q": "محم",
   "tiers": {
    "1": 1,
    "2": null,
    "3": 1,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "mohmaed",
   "tiers": {
    "1": 3,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "mohamad sala",
   "tiers": {
    "1": 3,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "salah",
   "tiers": {
    "1": 1,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "صلاح",
   "tiers": {
    "1": 1,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "yusuf",
   "tiers": {
    "1": null,
    "2": 3,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "يوسف",
   "tiers": {
    "1": null,
    "2": 3,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Joseph",
   "tiers": {
    "1": null,
    "2": 3,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "EPS-101",
   "tiers": {
    "1": 0,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "eps 10",
   "tiers": {
    "1": 2,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "arc",
   "tiers": {
    "1": null,
    "2": null,
    "3": 2,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "عبد الرحمن",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": 3,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "abdelrahman",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": 1,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "rahman",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": 1,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Kaled",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": 4,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "fatima",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": 3,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "السيد",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": 1,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "elsayed",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": 3,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "sayed",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": 1,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "ليلى",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": 0,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "laila",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": 3,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "layla",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": 0,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "ali",
   "tiers": {
    "1": null,
    "2": 1,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": 1,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "علي",
   "tiers": {
    "1": null,
    "2": 3,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": 1,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "omar ali",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": 1,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "عمر",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": 1,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "Ibrahim",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 1,
    "9": null,
    "10": null
   }
  },
  {
   "q": "إبراهيم",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "mhd",
   "tiers": {
    "1": 3,
    "2": null,
    "3": 3,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": 3,
    "9": null,
    "10": null
   }
  },
  {
   "q": "xyz",
   "tiers": {
    "1": null,
    "2": null,
    "3": null,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "hassan",
   "tiers": {
    "1": null,
    "2": null,
    "3": 1,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  },
  {
   "q": "حسن",
   "tiers": {
    "1": null,
    "2": null,
    "3": 1,
    "4": null,
    "5": null,
    "6": null,
    "7": null,
    "8": null,
    "9": null,
    "10": null
   }
  }
 ],
 "keys": [
  {
   "person": 1,
   "keys": {
    "full": [
     "mohamed salah",
     "محمد صلاح"
    ],
    "prefixes": [
     "m",
     "mo",
     "moh",
     "moha",
     "moham",
     "mohame",
     "mohamed",
     "s",
     "sa",
     "sal",
     "sala",
     "salah",
     "ص",
     "صل",
     "صلا",
     "صلاح",
     "م",
     "مح",
     "محم",
     "محمد"
    ],
    "skeletonPrefixes": [
     "=mhmd",
     "=sl",
     "mhm",
     "mhmd"
    ],
    "typo": [
     "p:0:hmd",
     "p:1:mmd",
     "p:2:mhd",
     "p:3:mhm",
     "s:mhmd"
    ],
    "castingId": "eps 101"
   }
  },
  {
   "person": 2,
   "keys": {
    "full": [
     "youssef ali"
    ],
    "prefixes": [
     "a",
     "al",
     "ali",
     "y",
     "yo",
     "you",
     "yous",
     "youss",
     "yousse",
     "youssef"
    ],
    "skeletonPrefixes": [
     "=l",
     "=ysf",
     "ysf"
    ],
    "typo": [
     "p:0:sf",
     "p:1:yf",
     "p:2:ys",
     "s:ysf"
    ],
    "castingId": "eps 202"
   }
  }
 ],
 "scores": {
  "fold": [
   [
    "ahmeed",
    "ahmid"
   ],
   [
    "eslam",
    "islam"
   ],
   [
    "hossameldin",
    "husamildin"
   ],
   [
    "islam",
    "islam"
   ],
   [
    "mohamed",
    "muhamid"
   ],
   [
    "mohammed",
    "muhamid"
   ],
   [
    "mostafa",
    "mustafa"
   ],
   [
    "moustafa",
    "mustafa"
   ],
   [
    "muhammad",
    "muhamad"
   ],
   [
    "noha",
    "nuha"
   ],
   [
    "philip",
    "filip"
   ],
   [
    "qadry",
    "kadri"
   ],
   [
    "sherif",
    "shirif"
   ],
   [
    "youssef",
    "iusif"
   ],
   [
    "yusuf",
    "iusuf"
   ],
   [
    "فاطمة",
    "فاطمه"
   ],
   [
    "مُحَمَّد",
    "محمد"
   ],
   [
    "مصطفى",
    "مصطفي"
   ],
   [
    "هبه",
    "هبه"
   ],
   [
    "يوسف",
    "يوسف"
   ],
   [
    "133",
    "133"
   ],
   [
    "Mohammed",
    "muhamid"
   ]
  ],
  "words": [
   [
    "ahmed",
    "ahmad",
    0.855,
    "spelling",
    true
   ],
   [
    "ahmed",
    "احمد",
    0.6,
    "sounds",
    false
   ],
   [
    "elsayed",
    "sayed",
    1.0,
    "exact",
    true
   ],
   [
    "hassan",
    "hasan",
    0.95,
    "spelling",
    true
   ],
   [
    "hossam",
    "hussam",
    0.95,
    "spelling",
    true
   ],
   [
    "hossam",
    "حسام",
    0.6,
    "sounds",
    false
   ],
   [
    "islam",
    "اسلام",
    0.6,
    "sounds",
    false
   ],
   [
    "karim",
    "kareem",
    0.95,
    "spelling",
    true
   ],
   [
    "m",
    "mohamed",
    0.4,
    "initial",
    false
   ],
   [
    "mo",
    "mona",
    0.4,
    "initial",
    false
   ],
   [
    "moh",
    "mohamed",
    0.8,
    "prefix",
    false
   ],
   [
    "mohamed",
    "mahmoud",
    0.6,
    "spelling",
    false
   ],
   [
    "mohamed",
    "muhammad",
    0.882143,
    "spelling",
    true
   ],
   [
    "mohamed",
    "محمد",
    0.6,
    "sounds",
    false
   ],
   [
    "mostafa",
    "moustafa",
    0.95,
    "spelling",
    true
   ],
   [
    "nour",
    "noura",
    0.8,
    "prefix",
    false
   ],
   [
    "nour",
    "نور",
    0.6,
    "sounds",
    false
   ],
   [
    "omar",
    "amr",
    0.0,
    null,
    false
   ],
   [
    "salah",
    "محمد",
    0.0,
    null,
    false
   ],
   [
    "sherif",
    "ashraf",
    0.0,
    null,
    false
   ],
   [
    "tyler",
    "taylor",
    0.633333,
    "spelling",
    false
   ],
   [
    "youssef",
    "yusuf",
    0.855,
    "spelling",
    true
   ],
   [
    "احمد",
    "حامد",
    0.0,
    null,
    false
   ],
   [
    "عبدالله",
    "عبدالله",
    1.0,
    "exact",
    true
   ],
   [
    "محمد",
    "محمود",
    0.68,
    "spelling",
    false
   ],
   [
    "مصطفي",
    "مصطفى",
    1.0,
    "exact",
    true
   ],
   [
    "ميدو",
    "مودي",
    0.6,
    "spelling",
    false
   ],
   [
    "نور",
    "نورا",
    0.8,
    "prefix",
    false
   ],
   [
    "يوسف",
    "يوسف",
    1.0,
    "exact",
    true
   ]
  ],
  "people": [
   {
    "q": "Abdel Rahman Nasser",
    "name": "Abdelrahman Naser",
    "score": 0.952717,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": "عبدالرحمن ناصر",
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Ahmed",
    "name": "Ahmed Ahmed",
    "score": 0.98,
    "prefix": true,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Ahmed Ahmed",
    "name": "Ahmed Ali",
    "score": 0.571667,
    "prefix": false,
    "reason": null,
    "strong": false,
    "missing": 1,
    "name_ar": null,
    "variant": "en",
    "in_order": false,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Ali Hassan",
    "name": "Hassan Ali",
    "score": 0.65,
    "prefix": false,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": false,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Elsayed Ali",
    "name": "Sayed Ali",
    "score": 1.0,
    "prefix": true,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": true,
    "first_strong": true
   },
   {
    "q": "Hana Mostafa",
    "name": "Hanaa Moustafa Kamel",
    "score": 0.876667,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": "هناء مصطفى كامل",
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Karim",
    "name": "Kareem Adel",
    "score": 0.855,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "M Salah",
    "name": "Mohamed Salah",
    "score": 0.631667,
    "prefix": true,
    "reason": "exact",
    "strong": false,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Mahmoud Salah",
    "name": "Mohamed Salah",
    "score": 0.723333,
    "prefix": true,
    "reason": "spelling",
    "strong": false,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Mohamed Salah",
    "name": "Mohamed Salah",
    "score": 1.0,
    "prefix": true,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": "محمد صلاح",
    "variant": "en",
    "in_order": true,
    "exact_full": true,
    "first_strong": true
   },
   {
    "q": "Mohamed Salah",
    "name": "Mohamed Salah Ali",
    "score": 0.957778,
    "prefix": true,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Mona Ahmed Hassan",
    "name": "Mona Hassan",
    "score": 0.716667,
    "prefix": false,
    "reason": null,
    "strong": false,
    "missing": 1,
    "name_ar": null,
    "variant": "en",
    "in_order": false,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Mona Hassan",
    "name": "Mona Ahmed Hassan",
    "score": 0.916667,
    "prefix": false,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Muhammad Salah",
    "name": "Mohamed Salah",
    "score": 0.87622,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Nour El Din",
    "name": "Noureldin Samy",
    "score": 0.428571,
    "prefix": false,
    "reason": null,
    "strong": false,
    "missing": 1,
    "name_ar": null,
    "variant": "en",
    "in_order": false,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Salah Mohamed",
    "name": "Mohamed Salah",
    "score": 0.65,
    "prefix": false,
    "reason": "exact",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": false,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Sara",
    "name": "Sarah Nabil",
    "score": 0.865769,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": "ساره نبيل",
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "Tyler Harvey",
    "name": "Taylor Harvey",
    "score": 0.749605,
    "prefix": true,
    "reason": "spelling",
    "strong": false,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "Youssef Ali",
    "name": "Yusuf Ali",
    "score": 0.853287,
    "prefix": true,
    "reason": "spelling",
    "strong": true,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": true
   },
   {
    "q": "محمد صلاح",
    "name": "Mohamed Salah",
    "score": 1.0,
    "prefix": true,
    "reason": "arabic",
    "strong": true,
    "missing": 0,
    "name_ar": "محمد صلاح",
    "variant": "ar",
    "in_order": true,
    "exact_full": true,
    "first_strong": true
   },
   {
    "q": "محمد صلاح",
    "name": "Mohamed Salah",
    "score": 0.54,
    "prefix": true,
    "reason": "sounds_like",
    "strong": false,
    "missing": 0,
    "name_ar": null,
    "variant": "en",
    "in_order": true,
    "exact_full": false,
    "first_strong": false
   },
   {
    "q": "نور",
    "name": null,
    "score": 0.73,
    "prefix": true,
    "reason": "arabic",
    "strong": false,
    "missing": 0,
    "name_ar": "نورا علي",
    "variant": "ar",
    "in_order": true,
    "exact_full": false,
    "first_strong": false
   }
  ],
  "$comment": "c17 (m77): scored name match. eps.name_match_* = nameMatch* in packages/domain/src/name-search.ts. Synthetic names only. Scores rounded to 6 places."
 }
}$fixture$::jsonb f;

insert into auth.users(id,instance_id,aud,role,email)values
 ('f1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','wpf-reader@example.invalid');
insert into public.app_capability_grants(principal_id,capability,active)values('f1000000-0000-4000-8000-000000000001','cast.read',true);

-- The fixture people (ids f2…01–), plus 60 filler people so paging crosses tiers.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at)
select ('f2000000-0000-4000-8000-'||lpad((p->>'id'),12,'0'))::uuid,p->>'casting_id',
 jsonb_build_object('name',p->>'name','casting_id',p->>'casting_id','languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','f1000000-0000-4000-8000-000000000001',now()-make_interval(mins=>(p->>'id')::integer)
from wpf_fixture,jsonb_array_elements(f->'people') p;
insert into eps.candidate_attributes(candidate_id,name_ar)
select ('f2000000-0000-4000-8000-'||lpad((p->>'id'),12,'0'))::uuid,p->>'name_ar' from wpf_fixture,jsonb_array_elements(f->'people') p where p->>'name_ar' is not null;
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at)
select ('f3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'WPF-FILL-'||n,
 jsonb_build_object('name',case when n%3=0 then 'Mohamed Filler '||n when n%3=1 then 'Muhammad Other '||n else 'Someone '||n end,'casting_id','WPF-FILL-'||n,
  'city',case when n%5=0 then 'Mohandessin' end,'languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','f1000000-0000-4000-8000-000000000001',now()-make_interval(hours=>n)
from generate_series(1,60) n;
select eps.refresh_candidate_projection(id) from eps.candidates where id::text like 'f2000000%' or id::text like 'f3000000%';

do $test$declare fx jsonb;item jsonb;p jsonb;k record;expected jsonb;got smallint;pid uuid;q text;
 all_ids uuid[];page jsonb;listed uuid[]:='{}';cursor text;tiers integer[];old_ids uuid[];new_ids uuid[];search jsonb;begin
 select f into fx from wpf_fixture;
 -- 1. Same normalisation, words and sound keys as TypeScript.
 for item in select jsonb_array_elements(fx->'normalise') loop
  perform pg_temp.ok('norm:'||(item->>0),eps.name_search_norm(item->>0)=item->>1,jsonb_build_object('db',eps.name_search_norm(item->>0),'ts',item->1));
 end loop;
 for item in select jsonb_array_elements(fx->'tokens') loop
  perform pg_temp.ok('tokens:'||(item->>0),to_jsonb(eps.name_search_tokens(eps.name_search_norm(item->>0)))=item->1,
   jsonb_build_object('db',to_jsonb(eps.name_search_tokens(eps.name_search_norm(item->>0))),'ts',item->1));
 end loop;
 for item in select jsonb_array_elements(fx->'skeletons') loop
  perform pg_temp.ok('skeleton:'||(item->>0),(select coalesce(jsonb_agg(eps.name_search_skeleton(t) order by i),'[]') from unnest(eps.name_search_tokens(eps.name_search_norm(item->>0))) with ordinality u(t,i))=item->1,
   jsonb_build_object('db',(select jsonb_agg(eps.name_search_skeleton(t) order by i) from unnest(eps.name_search_tokens(eps.name_search_norm(item->>0))) with ordinality u(t,i)),'ts',item->1));
 end loop;
 -- 2. Stored keys (built by the trigger) equal nameKeys.
 for item in select jsonb_array_elements(fx->'keys') loop
  pid:=('f2000000-0000-4000-8000-'||lpad(item->>'person',12,'0'))::uuid;
  select * into k from eps.candidate_name_keys where candidate_id=pid;
  perform pg_temp.ok('keys:'||(item->>'person'),k is not null
   and k.names='|'||(select string_agg(x,'|') from jsonb_array_elements_text(item->'keys'->'full') x)||'|'
   and to_jsonb(k.prefixes)=item->'keys'->'prefixes' and to_jsonb(k.skel_prefixes)=item->'keys'->'skeletonPrefixes'
   and to_jsonb(k.typo)=item->'keys'->'typo' and k.casting_norm=item->'keys'->>'castingId',
   jsonb_build_object('db',to_jsonb(k),'ts',item->'keys'));
 end loop;
 -- 3. Tier of every query against every fixture person = nameMatchTier (5 = other text is allowed only where TS says null).
 for item in select jsonb_array_elements(fx->'tiers') loop
  q:=item->>'q';
  for p in select jsonb_array_elements(fx->'people') loop
   pid:=('f2000000-0000-4000-8000-'||lpad(p->>'id',12,'0'))::uuid;
   select r.tier into got from eps.cast_library_ranked(jsonb_build_object('q',q)) r where r.id=pid;
   expected:=item->'tiers'->(p->>'id');
   perform pg_temp.ok('tier:'||q||':'||(p->>'id'),case when expected='null'::jsonb then got is null or got=5 else got=(expected#>>'{}')::smallint end,
    jsonb_build_object('db',got,'ts',expected));
  end loop;
 end loop;
 -- 4. Nobody the old matcher found is lost, and the matcher (facet counts) agrees with the ranked list.
 for search in select x from(values('{}'::jsonb),('{"q":"mohamed"}'),('{"q":"mohand"}'),('{"q":"wpf-fill-1"}'),('{"q":"محمد"}'),('{"q":"zzqq"}'),('{"q":"   "}'),
   ('{"q":"someone","city":"mohandessin","include_unknown":false}')) t(x) loop
  select coalesce(array_agg(c.id order by c.id),'{}') into old_ids from eps.candidates c where (c.id::text like 'f2000000%' or c.id::text like 'f3000000%') and eps.cast_library_row_ok(c,search);
  select coalesce(array_agg(r.id order by r.id),'{}') into new_ids from eps.cast_library_ranked(search) r where r.id::text like 'f2000000%' or r.id::text like 'f3000000%';
  perform pg_temp.ok('superset:'||search::text,old_ids<@new_ids,jsonb_build_object('old',cardinality(old_ids),'new',cardinality(new_ids)));
  perform pg_temp.ok('matches=ranked:'||search::text,(select coalesce(array_agg(m order by m),'{}') from eps.cast_library_matches(search) m where m::text like 'f2000000%' or m::text like 'f3000000%')=new_ids);
 end loop;
 -- 5. The Library lists best first and pages through tiers with no repeats or gaps (as the reader, through the RPC).
 select coalesce(array_agg(r.id),'{}') into all_ids from eps.cast_library_ranked('{"q":"mohamed"}') r join eps.candidates c on c.id=r.id
  where c.archived_at is null and c.merged_into_candidate_id is null;
 cursor:=null;tiers:='{}';
 loop
  page:=pg_temp.as_user('f1000000-0000-4000-8000-000000000001',format('select public.eps_search_candidates(%L::jsonb)',
   jsonb_build_object('q','mohamed','limit',7)||case when cursor is null then '{}'::jsonb else jsonb_build_object('cursor',cursor) end));
  listed:=listed||array(select (x->>'id')::uuid from jsonb_array_elements(coalesce(page->'data',page->'items','[]'::jsonb)) x);
  tiers:=tiers||array(select r.tier::integer from jsonb_array_elements(coalesce(page->'data',page->'items','[]'::jsonb)) x join eps.cast_library_ranked('{"q":"mohamed"}') r on r.id=(x->>'id')::uuid);
  cursor:=coalesce(page#>>'{page,next_cursor}',page->>'next_cursor');
  exit when cursor is null or cardinality(listed)>500;
 end loop;
 perform pg_temp.ok('paging:no-repeats',cardinality(listed)=(select count(distinct x) from unnest(listed) x),jsonb_build_object('listed',cardinality(listed)));
 perform pg_temp.ok('paging:everyone',(select array_agg(x order by x) from unnest(listed) x)=(select array_agg(x order by x) from unnest(all_ids) x),
  jsonb_build_object('listed',cardinality(listed),'expected',cardinality(all_ids)));
 perform pg_temp.ok('paging:best-first',tiers=(select array_agg(t order by t) from unnest(tiers) t),to_jsonb(tiers[1:20]));
 perform pg_temp.ok('paging:exact-first',listed[1]='f2000000-0000-4000-8000-000000000001'::uuid or tiers[1]<=1,jsonb_build_object('first',listed[1],'tier',tiers[1]));
 -- 6. Keys follow edits: a rename and an Arabic name change reach the keys through the projection trigger.
 update eps.candidates set facts=jsonb_set(facts,'{name}','"Youssef Renamed"') where id='f3000000-0000-4000-8000-000000000002';
 perform eps.refresh_candidate_projection('f3000000-0000-4000-8000-000000000002');
 perform pg_temp.ok('trigger:rename',exists(select 1 from eps.candidate_name_keys where candidate_id='f3000000-0000-4000-8000-000000000002' and 'ysf'=any(skel_prefixes)));
 perform pg_temp.ok('trigger:joseph',exists(select 1 from eps.cast_library_ranked('{"q":"Joseph"}') r where r.id='f3000000-0000-4000-8000-000000000002' and r.tier=3));
 -- 7. Aliases: adding one rebuilds keys; nothing is open to app roles.
 -- "Someone 5" sounds like s-m-n; an alias smn → ysf must reach the stored keys of people already in the Library.
 perform pg_temp.ok('alias:before',not exists(select 1 from eps.candidate_name_keys where candidate_id='f3000000-0000-4000-8000-000000000005' and 'ysf'=any(skel_prefixes)));
 insert into eps.name_search_aliases(alias,canonical) values('smn','ysf');
 perform pg_temp.ok('alias:rebuilt',exists(select 1 from eps.candidate_name_keys where candidate_id='f3000000-0000-4000-8000-000000000005' and 'ysf'=any(skel_prefixes)));
 -- 8. Someone written with triggers off (a restore) has no keys row; the search works their keys out instead.
 perform set_config('session_replication_role','replica',true);
 insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at)
 values('f4000000-0000-4000-8000-000000000001','WPF-NOKEYS',jsonb_build_object('name','Mohamed Nokeys','casting_id','WPF-NOKEYS','languages','[]'::jsonb,'accents','[]'::jsonb),
  'archive','f1000000-0000-4000-8000-000000000001',now());
 perform set_config('session_replication_role','origin',true);
 perform pg_temp.ok('nokeys:absent',not exists(select 1 from eps.candidate_name_keys where candidate_id='f4000000-0000-4000-8000-000000000001'));
 perform pg_temp.ok('nokeys:ranked',(select r.tier from eps.cast_library_ranked('{"q":"Muhammad"}') r where r.id='f4000000-0000-4000-8000-000000000001')=3);
 perform pg_temp.ok('grants:keys',not has_table_privilege('authenticated','eps.candidate_name_keys','select') and not has_table_privilege('anon','eps.candidate_name_keys','select'));
 perform pg_temp.ok('grants:helpers',not has_function_privilege('authenticated','eps.cast_library_ranked(jsonb)','execute') and not has_function_privilege('anon','eps.name_search_norm(text)','execute'));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from wpf_result))::text;
rollback;
