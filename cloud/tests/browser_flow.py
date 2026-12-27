"""Prueba de la distribución React en una base local desechable."""
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect
import os

url='http://127.0.0.1:8765/'
errors=[]
with sync_playwright() as play:
    browser=play.chromium.launch(executable_path=os.getenv('CHROMIUM') or None,args=['--enable-unsafe-swiftshader'])
    context=browser.new_context(viewport={'width':1366,'height':850})
    context.route('https://**',lambda route:route.abort())
    p=context.new_page()
    p.set_default_timeout(9500)
    p.on('pageerror',lambda err:errors.append(str(err)))
    def capture(n):
        if os.getenv('VESMOVE_CAPTURE'):p.screenshot(path='/tmp/'+n+'.jpg')
    def click(label):
        p.get_by_role('button',name=label,exact=True).first.click()
    try:
        p.goto(url)
        p.get_by_text('Abrir mapa',exact=False).first.wait_for()
        capture('home')
        p.locator('summary').first.click()
        click('Iniciar sesión')
        expect(p.locator('#pantalla-acceso')).to_be_visible()
        capture('login')
        p.set_viewport_size({'width':390,'height':840})
        capture('mobile')
        p.locator('dialog[open] .vm-acceso-opciones button').nth(1).click()
        p.fill('[name=correo]',uuid4().hex+'@example.com')
        password=uuid4().hex
        p.fill('[name=clave]',password)
        p.fill('[name=confirmacion]',password)
        click('Continuar')
        expect(p.locator('#pantalla-acceso')).not_to_be_visible()
        p.locator('.vm-tabs a[href="#simulador"]').click()
        click('Usar Av. Pastor Sevilla')
        p.select_option('#dia-sim','laboral')
        p.select_option('#hora-ruta','22')
        p.select_option('#ritmo','10')
        capture('sim')
        p.set_viewport_size({'width':1366,'height':850})
        click('Iniciar demo')
        p.select_option('#ritmo','100')
        capture('sim2')
        expect(p.get_by_text('Viaje guardado en Historial',exact=False).first).to_be_visible(timeout=45000)
        p.locator('.vm-tabs a[href="#historial"]').click()
        click('Simuladas')
        p.locator('.vm-perfil article').first.wait_for()
        capture('hist')
        click('Usar estos puntos')
        p.get_by_role('button',name='Simular esta ruta').wait_for(timeout=30000)
        click('Simular esta ruta')
        p.select_option('#ritmo','100')
        click('Iniciar')
        click('Pausar')
        p.select_option('#ritmo','50')
        click('Iniciar')
        expect(p.get_by_text('Viaje guardado en Historial',exact=False).first).to_be_visible(timeout=45000)
        p.locator('.vm-tabs a[href="#mapa"]').click()
        p.locator('.vm-tabs a[href="#perfil"]').click()
        p.locator('.vm-perfil').get_by_role('button',name='Cerrar sesión',exact=True).click()
        expect(p.locator('#inicio')).to_be_visible()
        assert not errors,errors
        print('OK: portada, registro, simulador, historial, perfil y salida')
    except Exception:
        capture('error')
        print(errors,p.locator('body').inner_text()[:650])
        raise
    finally:
        browser.close()
