# Screenshots every rendered form in synthetic/templates/ so the field layout can be reviewed.
# Usage: python3 synthetic/screenshot-forms-2026-12-11.py
# Uses Playwright Chromium when it is installed; otherwise WeasyPrint (HTML -> PDF) plus pdftoppm (PDF -> PNG).
import pathlib, subprocess, tempfile

here = pathlib.Path(__file__).resolve().parent
out = here / "screenshots"
out.mkdir(exist_ok=True)
pages = sorted((here / "templates").glob("*.html"))

def with_playwright():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1140, "height": 900})
        for f in pages:
            page.goto(f.as_uri())
            page.screenshot(path=str(out / (f.stem + ".png")), full_page=True)
            print("saved", f.stem + ".png")
        b.close()

def with_weasyprint():
    from weasyprint import HTML, CSS
    size = CSS(string="@page { size: 1140px 1560px; margin: 0 }")
    for f in pages:
        with tempfile.TemporaryDirectory() as t:
            pdf = pathlib.Path(t) / "page.pdf"
            HTML(filename=str(f)).write_pdf(str(pdf), stylesheets=[size])
            subprocess.run(["pdftoppm", "-png", "-r", "110", "-singlefile", "-f", "1", "-l", "1", str(pdf), str(out / f.stem)], check=True)
        print("saved", f.stem + ".png")

try:
    with_playwright()
except Exception as e:
    print("Playwright unavailable, using WeasyPrint:", str(e).splitlines()[0])
    with_weasyprint()
