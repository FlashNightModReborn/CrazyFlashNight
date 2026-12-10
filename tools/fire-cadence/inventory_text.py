"""Strict source decoding with byte/declaration evidence; never guesses a legacy codepage."""
import codecs
import re


def decode_source(raw: bytes):
    if raw.startswith(b'\xef\xbb\xbf'):
        return raw.decode('utf-8-sig'), 'utf-8', 'bom'
    if raw.startswith(b'\xff\xfe\x00\x00'):
        return raw.decode('utf-32'), 'utf-32-le', 'bom'
    if raw.startswith(b'\x00\x00\xfe\xff'):
        return raw.decode('utf-32'), 'utf-32-be', 'bom'
    if raw.startswith(b'\xff\xfe'):
        return raw.decode('utf-16'), 'utf-16-le', 'bom'
    if raw.startswith(b'\xfe\xff'):
        return raw.decode('utf-16'), 'utf-16-be', 'bom'
    declaration = re.match(br'\s*<\?xml\s+[^>]*\bencoding\s*=\s*[\"\']([A-Za-z0-9_.:-]+)[\"\']', raw[:512], re.I)
    if declaration:
        name = codecs.lookup(declaration.group(1).decode('ascii')).name
        # Some historical mobile settings declare UTF-16 while the actual XML
        # signature is eight-bit ASCII. UTF-16 would silently turn it into junk.
        if name.startswith(('utf-16', 'utf-32')):
            return raw.decode('utf-8'), 'utf-8', 'xml-byte-order-mismatch:declared=' + name
        return raw.decode(name), name, 'xml-declaration'
    return raw.decode('utf-8'), 'utf-8', 'strict-default'
