/** <tell>…</tell> and <insert>…</insert> are for the voice app. bb's Markdown leaves the tags out by itself, but where one stands
 *  alone on its line it takes the lines right below it for HTML and shows their Markdown marks (**, -). In code they stay. */
export const untag = (s: string) =>
  /<\/?(tell|insert)>/.test(s) ? s.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((p, i) => (i % 2 ? p : p.replace(/<\/?(?:tell|insert)>/g, ""))).join("") : s;
