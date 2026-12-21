-- pgTAP: banner picture names with variants (migration 0218, renumbered from 0215; DBSCHEMA C-215). The CHECK on growth.home_banner.image_path and the two storage policies.
-- Fixture ids use the prefix 'b2150000'. All rolled back.
begin;
set local search_path to extensions, public;
select no_plan();

insert into auth.users (id, email) values ('b2150000-0000-7000-8000-000000000001', 'pgt-0215@korza.internal');
insert into identity.user_profile (user_id, display_name) values ('b2150000-0000-7000-8000-000000000001', 'Pgt 0215')
on conflict (user_id) do nothing;

select lives_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/b2150000-0000-7000-8000-0000000000a1.webp', 'Old style', '/', 'b2150000-0000-7000-8000-000000000001')$$, 'an old-style name still works');
select lives_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/b2150000-0000-7000-8000-0000000000a2_640-1280-1600.webp', 'Two variants', '/', 'b2150000-0000-7000-8000-000000000001')$$, 'an original that lists two variants works');
select lives_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/b2150000-0000-7000-8000-0000000000a3_640-900.webp', 'One variant', '/', 'b2150000-0000-7000-8000-000000000001')$$, 'an original that lists one variant works');
select throws_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/b2150000-0000-7000-8000-0000000000a4-640.webp', 'A variant file is not an original', '/', 'b2150000-0000-7000-8000-000000000001')$$, '23514', null, 'a variant file name cannot be the banner picture');
select throws_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/b2150000-0000-7000-8000-0000000000a5_640.webp', 'One number only', '/', 'b2150000-0000-7000-8000-000000000001')$$, '23514', null, 'the original must list a variant and its own width');
select throws_ok($$insert into growth.home_banner (image_path, alt_en, link, created_by) values ('banners/../x.webp', 'Bad', '/', 'b2150000-0000-7000-8000-000000000001')$$, '23514', null, 'a path trick is refused');

select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('cms_banners_insert', 'cms_banners_delete')
            and (coalesce(with_check, '') || coalesce(qual, '')) like '%cms.edit%'), 2, 'both storage policies still need cms.edit');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('cms_banners_insert', 'cms_banners_delete')
            and (coalesce(with_check, '') || coalesce(qual, '')) like '%[0-9]{3,4}%'), 2, 'both policies know the variant names');

select * from finish();
rollback;
