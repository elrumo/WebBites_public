/** The search index's filter for one tag. Quoted: a tag may have a space in it. */
export const tagFilter = (tag) => `tags = "${String(tag).replace(/["\\]/g, '\\$&')}"`
