/*
 * .emw source transpiler — TypeScript port of the platform ScriptSourceTranspiler
 * (android/.../ScriptSourceTranspiler.java, apple ScriptJSXTranspiler.swift, etc.).
 *
 * Two passes, identical to the native engines so the SAME scripts run unchanged:
 *   1. ES module imports  ->  require(...) + var bindings.
 *        import { a, b as c } from "mod";
 *          => var __emw_mod_0 = require("mod"); var a = __emw_mod_0.a; var c = __emw_mod_0.b;
 *   2. JSX elements        ->  JSX.h(Tag, props, ...children).
 *
 * The result is a CommonJS-style module body evaluated with an injected
 * require/module/exports plus the native bridge globals.
 */

const NAMED_IMPORT = /^import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["'];?\s*$/;
const NAMESPACE_IMPORT = /^import\s+\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+)["'];?\s*$/;
const SIDE_EFFECT_IMPORT = /^import\s+["']([^"']+)["'];?\s*$/;

export function transpile(source: string): string {
  return new JsxParser(transpileImports(source ?? "")).transpile();
}

function leadingWhitespace(value: string): string {
  let i = 0;
  while (i < value.length && (value[i] === " " || value[i] === "\t")) i++;
  return value.slice(0, i);
}

function transformImportLine(line: string, moduleIndex: number): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("import ")) return null;
  const leading = leadingWhitespace(line);

  const named = NAMED_IMPORT.exec(trimmed);
  if (named) {
    const moduleVar = `__emw_mod_${moduleIndex}`;
    let out = `${leading}var ${moduleVar} = require("${named[2]}");`;
    for (const binding of named[1].split(",")) {
      const part = binding.trim();
      if (part === "") continue;
      const pieces = part.split(/\s+/);
      let exported: string;
      let local: string;
      if (pieces.length === 1) {
        exported = pieces[0];
        local = pieces[0];
      } else if (pieces.length === 3 && pieces[1] === "as") {
        exported = pieces[0];
        local = pieces[2];
      } else {
        throw new Error(`Unsupported import binding: ${part}`);
      }
      out += ` var ${local} = ${moduleVar}.${exported};`;
    }
    return out;
  }

  const namespace = NAMESPACE_IMPORT.exec(trimmed);
  if (namespace) {
    return `${leading}var ${namespace[1]} = require("${namespace[2]}");`;
  }

  const sideEffect = SIDE_EFFECT_IMPORT.exec(trimmed);
  if (sideEffect) {
    return `${leading}require("${sideEffect[1]}");`;
  }

  throw new Error(`Unsupported import syntax: ${trimmed}`);
}

function transpileImports(source: string): string {
  const lines = source.split(/\r\n|\r|\n/);
  let out = "";
  let moduleIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    const transformed = transformImportLine(lines[i], moduleIndex);
    if (transformed != null) {
      moduleIndex++;
      out += transformed;
    } else {
      out += lines[i];
    }
    if (i < lines.length - 1) out += "\n";
  }
  return out;
}

const isLetter = (c: string) => /[A-Za-z]/.test(c);
const isLetterOrDigit = (c: string) => /[A-Za-z0-9]/.test(c);
const isUpper = (c: string) => c >= "A" && c <= "Z";
const isWhitespace = (c: string) => /\s/.test(c);

class JsxParser {
  private index = 0;
  private readonly source: string;
  constructor(source: string) {
    this.source = source;
  }

  transpile(): string {
    let out = "";
    while (!this.isAtEnd()) {
      if (this.startsLineComment()) out += this.consumeLineComment();
      else if (this.startsBlockComment()) out += this.consumeBlockComment();
      else if (this.current() === '"' || this.current() === "'" || this.current() === "`")
        out += this.consumeQuotedString(this.current());
      else if (this.current() === "<" && this.looksLikeJsxElementStart(this.index)) out += this.parseElement();
      else out += this.advance();
    }
    return out;
  }

  private parseElement(): string {
    this.consume("<");
    const tag = this.parseTagName();
    if (tag === "") throw new Error("unterminated JSX element");

    const attributes: Array<[string, string]> = [];
    let selfClosing = false;
    while (!this.isAtEnd()) {
      this.skipWhitespace();
      if (this.startsWith("/>")) {
        this.index += 2;
        selfClosing = true;
        break;
      }
      if (this.current() === ">") {
        this.advance();
        break;
      }
      attributes.push(this.parseAttribute());
    }

    const children: string[] = [];
    let closed = selfClosing;
    while (!selfClosing && !this.isAtEnd()) {
      if (this.startsWith("</")) {
        this.index += 2;
        const closingTag = this.parseTagName();
        this.skipWhitespace();
        this.consume(">");
        if (closingTag !== tag) {
          throw new Error(`mismatched JSX closing tag: expected </${tag}>, found </${closingTag}>`);
        }
        closed = true;
        break;
      }
      if (this.current() === "<" && this.looksLikeJsxElementStart(this.index)) {
        children.push(this.parseElement());
        continue;
      }
      if (this.current() === "{") {
        const expression = this.parseBraceExpression();
        if (expression.trim() !== "") children.push(expression);
        continue;
      }
      const normalized = this.normalizeText(this.parseTextChild());
      if (normalized !== "") children.push(this.jsStringLiteral(normalized));
    }
    if (!closed) throw new Error(`unterminated JSX element <${tag}>`);

    const args = [this.tagReference(tag), this.makeProps(attributes), ...children];
    return `JSX.h(${args.join(", ")})`;
  }

  private parseAttribute(): [string, string] {
    const name = this.parseAttributeName();
    if (name === "") throw new Error(`unsupported JSX attribute near ${this.current()}`);
    this.skipWhitespace();
    if (this.current() !== "=") return [name, "true"];
    this.advance();
    this.skipWhitespace();
    if (this.current() === "{") return [name, this.parseBraceExpression()];
    if (this.current() === '"' || this.current() === "'") return [name, this.consumeQuotedString(this.current())];
    const start = this.index;
    while (!this.isAtEnd() && !isWhitespace(this.current()) && this.current() !== ">" && !this.startsWith("/>"))
      this.advance();
    return [name, this.source.slice(start, this.index)];
  }

  private parseBraceExpression(): string {
    this.consume("{");
    const start = this.index;
    let depth = 1;
    while (!this.isAtEnd()) {
      if (this.startsLineComment()) {
        this.consumeLineComment();
        continue;
      }
      if (this.startsBlockComment()) {
        this.consumeBlockComment();
        continue;
      }
      if (this.current() === '"' || this.current() === "'" || this.current() === "`") {
        this.consumeQuotedString(this.current());
        continue;
      }
      const c = this.advance();
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) return this.source.slice(start, this.index - 1);
      }
    }
    throw new Error("unterminated JSX expression");
  }

  private parseTextChild(): string {
    const start = this.index;
    while (!this.isAtEnd() && this.current() !== "<" && this.current() !== "{") this.advance();
    return this.source.slice(start, this.index);
  }

  private parseTagName(): string {
    const start = this.index;
    while (!this.isAtEnd() && this.isTagNameCharacter(this.current())) this.advance();
    return this.source.slice(start, this.index);
  }

  private parseAttributeName(): string {
    const start = this.index;
    while (!this.isAtEnd() && this.isAttributeNameCharacter(this.current())) this.advance();
    return this.source.slice(start, this.index);
  }

  private makeProps(attributes: Array<[string, string]>): string {
    if (attributes.length === 0) return "null";
    const pairs = attributes.map(([k, v]) => `${this.propertyKey(k)}: ${v}`);
    return `{ ${pairs.join(", ")} }`;
  }

  private propertyKey(name: string): string {
    return this.isIdentifier(name) ? name : this.jsStringLiteral(name);
  }

  private tagReference(tag: string): string {
    return this.isIdentifier(tag) ? tag : this.jsStringLiteral(tag);
  }

  private normalizeText(text: string): string {
    return text.trim().replace(/\s+/g, " ");
  }

  private jsStringLiteral(value: string): string {
    let out = '"';
    for (const c of value) {
      switch (c) {
        case '"':
          out += '\\"';
          break;
        case "\\":
          out += "\\\\";
          break;
        case "\n":
          out += "\\n";
          break;
        case "\r":
          out += "\\r";
          break;
        case "\t":
          out += "\\t";
          break;
        default:
          if (c.charCodeAt(0) < 0x20) out += "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase();
          else out += c;
      }
    }
    return out + '"';
  }

  private isAtEnd(): boolean {
    return this.index >= this.source.length;
  }
  private current(): string {
    return this.isAtEnd() ? "\0" : this.source[this.index];
  }
  private peek(): string {
    const next = this.index + 1;
    return next < this.source.length ? this.source[next] : "\0";
  }
  private advance(): string {
    return this.source[this.index++];
  }
  private startsLineComment(): boolean {
    return this.current() === "/" && this.peek() === "/";
  }
  private startsBlockComment(): boolean {
    return this.current() === "/" && this.peek() === "*";
  }
  private startsWith(text: string): boolean {
    return this.source.startsWith(text, this.index);
  }
  private skipWhitespace(): void {
    while (!this.isAtEnd() && isWhitespace(this.current())) this.advance();
  }
  private consume(expected: string): void {
    if (this.current() !== expected) throw new Error(`expected ${expected}`);
    this.advance();
  }

  private consumeLineComment(): string {
    const start = this.index;
    while (!this.isAtEnd() && this.current() !== "\n") this.advance();
    if (!this.isAtEnd()) this.advance();
    return this.source.slice(start, this.index);
  }

  private consumeBlockComment(): string {
    const start = this.index;
    this.index += 2;
    while (!this.isAtEnd()) {
      if (this.current() === "*" && this.peek() === "/") {
        this.index += 2;
        break;
      }
      this.advance();
    }
    return this.source.slice(start, this.index);
  }

  private consumeQuotedString(quote: string): string {
    const start = this.index;
    this.advance();
    while (!this.isAtEnd()) {
      const c = this.advance();
      if (c === "\\") {
        if (!this.isAtEnd()) this.advance();
        continue;
      }
      if (c === quote) break;
    }
    return this.source.slice(start, this.index);
  }

  private looksLikeJsxElementStart(start: number): boolean {
    if (start >= this.source.length || this.source[start] !== "<") return false;
    let cursor = start + 1;
    if (cursor >= this.source.length || !isUpper(this.source[cursor])) return false;
    while (cursor < this.source.length && this.isTagNameCharacter(this.source[cursor])) cursor++;
    while (cursor < this.source.length && isWhitespace(this.source[cursor])) cursor++;
    if (cursor >= this.source.length) return false;
    const c = this.source[cursor];
    if (c === ">") return true;
    if (c === "/") return cursor + 1 < this.source.length && this.source[cursor + 1] === ">";
    return this.isAttributeNameStart(c);
  }

  private isTagNameCharacter(c: string): boolean {
    return isLetterOrDigit(c) || c === "_" || c === ".";
  }
  private isAttributeNameCharacter(c: string): boolean {
    return isLetterOrDigit(c) || c === "_" || c === "-" || c === ":";
  }
  private isAttributeNameStart(c: string): boolean {
    return isLetter(c) || c === "_" || c === ":";
  }
  private isIdentifier(value: string): boolean {
    if (!value) return false;
    if (!isLetter(value[0]) && value[0] !== "_" && value[0] !== "$") return false;
    for (let i = 1; i < value.length; i++) {
      const c = value[i];
      if (!isLetterOrDigit(c) && c !== "_" && c !== "$") return false;
    }
    return true;
  }
}
