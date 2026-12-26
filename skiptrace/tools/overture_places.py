"""Overture Maps places (open data, CDLA-Permissive 2.0): every US place that prints a phone, cut down to what a match needs. Counts in the log only."""
import re, sys, time, urllib.request
import duckdb
B = "https://overturemaps-us-west-2.s3.amazonaws.com/"
x = urllib.request.urlopen(B + "?list-type=2&prefix=release/&delimiter=/").read().decode()
rel = sorted(re.findall(r"<Prefix>release/([^<]+)/</Prefix>", x))
print("releases", rel[-4:], flush=True)
c = duckdb.connect()
c.execute("install httpfs; load httpfs; set s3_region='us-west-2'; set threads=8; set memory_limit='10GB'")
src = f"s3://overturemaps-us-west-2/release/{rel[-1]}/theme=places/type=place/*"
cols = {r[0]: r[1] for r in c.execute(f"describe select * from read_parquet('{src}', hive_partitioning=0) limit 0").fetchall()}
print({k: v[:160] for k, v in cols.items() if k not in ("geometry", "bbox", "brand")}, flush=True)
kind = "categories.primary" if "categories" in cols else "basic_category" if "basic_category" in cols else "taxonomy.primary" if "taxonomy" in cols else "null"
t = time.time()
c.execute(f"""copy (select names.primary as name, phones as phones, addresses[1].freeform as street, addresses[1].locality as city, left(addresses[1].postcode,5) as zip, addresses[1].region as state,
  {kind} as kind, confidence, list_distinct(list_transform(sources, s -> s.dataset)) as src
  from read_parquet('{src}', hive_partitioning=0) where bbox.xmin between -179 and -65 and bbox.ymin between 18 and 72 and addresses[1].country='US' and len(phones)>0) to 'places.parquet' (format parquet, compression zstd)""")
print(round(time.time() - t), "s")
print(c.execute("select count(*), count(distinct phones[1]), count(*) filter (regexp_matches(street,'^[0-9]+ ')) from 'places.parquet'").fetchall())
print(c.execute("select state,count(*) n from 'places.parquet' group by 1 order by 2 desc limit 15").fetchall())
print(c.execute("select unnest(src) s,count(*) n from 'places.parquet' group by 1 order by 2 desc limit 10").fetchall())
