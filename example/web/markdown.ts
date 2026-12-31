import MarkdownIt from 'markdown-it';
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true });
markdown.disable('image');
markdown.validateLink = (link) => /^https?:\/\//i.test(link);
markdown.renderer.rules.link_open = (tokens, index, options, _env, self) => {
    const token = tokens[index]!;
    token.attrSet('rel', 'noopener noreferrer');
    token.attrSet('target', '_blank');
    return self.renderToken(tokens, index, options);
};
export function format(text: string) {
    return markdown.render(text);
}
