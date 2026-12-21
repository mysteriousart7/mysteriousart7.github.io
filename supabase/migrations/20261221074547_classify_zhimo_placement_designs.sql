-- The drawings are original designs. Their on-body images are AI previews.
-- Match the original file as well as the ID to leave replacements untouched.
with moved(id, slug, preview) as (
  values
    ('seed-6DC515BA', 'mo-lu-liu-jin', 'f163a35d4a29'),
    ('seed-EF62D09B', 'hua-jian', '711fbd411a82'),
    ('seed-AF8412B2', 'guan-zhao', 'c223e2add451')
)
update public.studio_works as w
set kind = 'design',
    content = w.content || jsonb_build_object(
      'image', '/images/zhimo/designs/' || moved.slug || '.jpeg',
      'thumb', '/assets/previews/zhimo-designs-' || moved.slug || '-' || moved.preview || '.webp',
      'srcset', '',
      'description', case
        when w.content->>'description' like '%AI 上身效果图%' then w.content->>'description'
        when coalesce(trim(w.content->>'description'), '') = '' then 'AI 上身效果图。'
        when trim(w.content->>'description') ~ '[。！？]$' then trim(w.content->>'description') || 'AI 上身效果图。'
        else trim(w.content->>'description') || '。AI 上身效果图。'
      end
    ),
    version = w.version + 1
from moved
where w.id = moved.id and w.artist_id = 'zhimo' and w.kind = 'photo'
  and w.content->>'image' = '/images/zhimo/photos/' || moved.slug || '.jpeg';
