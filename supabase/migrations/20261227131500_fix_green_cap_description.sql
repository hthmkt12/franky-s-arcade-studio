-- The green cap was restocked, but its text still said it was sold out.
UPDATE public.products
   SET description = 'Forest green wool cap. Limited run.'
 WHERE slug = 'frankys-green'
   AND description = 'Forest green wool cap. Limited run, currently sold out.';
