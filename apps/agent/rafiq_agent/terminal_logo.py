"""Rafiq's look in the terminal (tui.py), pixel by pixel: the character from the app's Models
page (Open Peeps, CC0) at its laptop, coloured and with its face drawn by hand, and the name
in Arabic and Latin. Two pixels make one character cell (▀ with the top pixel as the colour
and the bottom one as the background): every terminal font has that one.

"." is transparent; the other letters are PALETTE colours."""

PALETTE = {
    "A": "#f6dcc6",
    "B": "#ebcdb4",
    "C": "#c9ab93",
    "D": "#af9f8b",
    "E": "#e98a32",
    "F": "#cb8a4c",
    "G": "#e38834",
    "H": "#d58438",
    "I": "#c27f40",
    "J": "#ad7947",
    "K": "#8d8172",
    "L": "#937352",
    "M": "#856c51",
    "N": "#71685c",
    "O": "#6e6357",
    "P": "#68635a",
    "Q": "#686359",
    "R": "#67635a",
    "S": "#755f4d",
    "T": "#705845",
    "U": "#705844",
    "V": "#685f54",
    "W": "#685a4d",
    "X": "#515258",
    "Y": "#4b4e58",
    "Z": "#4a4e58",
    "1": "#3a3632",
    "2": "#141416",
    "3": "#f0ba96",
    "4": "#784632",
    "0": "#f4f2ea",  # the name
}

PEEP = [
    "..............VWTUUUTW............",
    "............WTUUUUUUUUUW..........",
    "..........TUUUUUUUUUUUU...........",
    "........WUUUUUUUUUUUUUT...........",
    "........TUUSKMNSSTTSUU............",
    "........WUUKAAAAAAACV.............",
    "........WUUKAAAAAAABP.............",
    "........TUSCAAAAAAABP.............",
    "........TUKA1111A1111.............",
    "........WUK11A2111A21.............",
    "........QKDA1A21A1A21.............",
    "........NCKA1111A1111.............",
    "........PKCAAAAAAAA3C.............",
    "..........NBA3AAAA4AD.............",
    "...........KBAA444ACN.............",
    "...........NNACAACKP..............",
    "..........NIKADDDK................",
    "..........MGIDBAADN...............",
    ".......OLHGLEHLCACDN..............",
    ".....NJGEEEHJEJDADKGIN............",
    "....LGEEEEEELJJDKKIEEGM...........",
    "...LEEHIGGEEHJJNLHGEEEIP..........",
    "..PHEEEJGJEEEEEHLEEEEEEN...PRRRRVR",
    "..MEEEELGLEEEEEEIEEEEIMVXXXYZZZZZR",
    "..IEEEELEJEEEEEEEEEEESZZZZZZZZZZYR",
    ".PGEEEEJEGEEEEEEEEEEHXZZZZZZZZZZX.",
    ".MEEEGEHEEEEEEEEEEEEJXZZZZZXMXZZX.",
    ".JEEEILEEEEEEEEEEEEEMZZZZZZFEFZZX.",
    "PHEEEEMEEEEEEEEEEIHGVZZZZZZFEJZZR.",
    "OEEEEGMEEEEEEEHJKDKJXZZZZZZXMXZZR.",
    "MGEEEHLEEEHILDCBCCDKYZZZZZZZZZZYP.",
    "KDKLJIJIJDCCDAAACDDNZZZZZZZZZZZX..",
]

NAME_AR = [
    "..................00..........",
    "..................00..........",
    "....00.00.....................",
    "..................000.........",
    "......000........00.00........",
    ".....00.00...00..00.00.....00.",
    "00...00.00...00...0000.....00.",
    "00....0000000000000000.....00.",
    "00......0000000000000......00.",
    "00......00................00..",
    ".00000000....00.00......0000..",
    "..000000................000...",
]

NAME = [
    "000000...........000.00........",
    "00...00.........00...00........",
    "00...00.........00.............",
    "00...00..00000.00000.00..00000.",
    "000000.......00.00...00.00..00.",
    "00.00.....00000.00...00.00..00.",
    "00..00...00..00.00...00.00..00.",
    "00...00..00..00.00...00.00..00.",
    "00...00...00000.00...00..00000.",
    "............................00.",
    "............................00.",
    "...............................",
]


def half_blocks(rows: list[str]):
    """The drawing as a rich Text of half blocks."""
    from rich.style import Style
    from rich.text import Text

    if len(rows) % 2:
        rows = [*rows, "." * len(rows[0])]
    out = Text()
    for y in range(0, len(rows), 2):
        for top, bottom in zip(rows[y], rows[y + 1], strict=True):
            up, down = PALETTE.get(top), PALETTE.get(bottom)
            if up and down:
                out.append("▀", Style(color=up, bgcolor=down))
            elif up:
                out.append("▀", Style(color=up))
            elif down:
                out.append("▄", Style(color=down))
            else:
                out.append(" ")
        if y + 2 < len(rows):
            out.append("\n")
    return out
