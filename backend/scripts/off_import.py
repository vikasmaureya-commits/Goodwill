"""Branch 4, step 2: filter the Open Food Facts export to German products that match our item types.

1. Download the CSV export (en.openfoodfacts.org.products.csv.gz) from https://world.openfoodfacts.org/data
2. python scripts/off_import.py en.openfoodfacts.org.products.csv.gz off_matches.csv
3. Check the matches by hand (delete wrong rows, set checked to true), then import the CSV into the
   `products` table in the Supabase table editor.
Licence: data under ODbL (name Open Food Facts as the source); photos CC BY-SA, product detail views only.
Medicines and household goods are not in Open Food Facts and stay our own entries."""
import sys
import duckdb

# item id -> category tag, most specific first (bread rolls before breads)
TAGS = [('broetchen', 'en:bread-rolls'), ('brot', 'en:breads'), ('milch', 'en:milks'), ('aepfel', 'en:apples'),
        ('eier', 'en:eggs'), ('kaese', 'en:cheeses'), ('wurst', 'en:sausages'), ('butter', 'en:butters'),
        ('joghurt', 'en:yogurts'), ('kartoffeln', 'en:potatoes'), ('gemuese', 'en:carrots'), ('bananen', 'en:bananas'),
        ('nudeln', 'en:pastas'), ('reis', 'en:rices'), ('zucker', 'en:sugars'), ('kaffee', 'en:coffees'),
        ('tee', 'en:teas'), ('saft', 'en:fruit-juices'), ('wasser', 'en:waters')]


def run(src: str, dst: str):
    case = ' '.join(f"when list_contains(cats, '{tag}') then '{item}'" for item, tag in TAGS)
    duckdb.sql(f'''
      copy (
        select code as barcode, item_id, product_name as name, brands as brand, image_url, false as checked from (
          select *, case {case} end as item_id from (
            select code, product_name, brands, image_url, string_split(categories_tags, ',') as cats
            from read_csv('{src}', delim='\t', quote='', header=true, all_varchar=true, ignore_errors=true)
            where list_contains(string_split(countries_tags, ','), 'en:germany')
              and code is not null and product_name is not null))
        where item_id is not null
        qualify row_number() over (partition by barcode) = 1
        order by item_id, name
      ) to '{dst}' (header, delimiter ',')''')
    for item, n in duckdb.sql(f"select item_id, count(*) from read_csv('{dst}') group by 1 order by 1").fetchall():
        print(f'{item}: {n}')


if __name__ == '__main__':
    run(*sys.argv[1:3])
