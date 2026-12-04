# Auditoria de conversiones

Fuente: hoja `Conversions` de `Façade CO2 Calculator 260629.xlsm`.
Verificado el 2026-09-30 mediante valores, formulas, relleno y proteccion.
No se ha modificado el libro ni ejecutado o auditado su VBA.

El verde (tema 6, tint 0.3999755851924192) destaca la cantidad de conversion,
no las entradas editables. Todas estas celdas verdes estan bloqueadas.
Los factores EPD numerados tienen tema 7, tint 0.7999816888943144 y estan
desbloqueados. Las entradas geometricas normalmente no tienen relleno;
D9 tiene tema 0, tint -0.0499893185216834 y esta desbloqueada.
No hay formatos condicionales en esta hoja.

Criterio visual confirmado por el usuario: las entradas blancas son editables;
los valores sombreados son referencias o resultados de solo lectura. Por ello,
los factores EPD azules no se editan en el modal aunque Excel los desbloquee.
Se conserva D9 (casi blanco) como entrada de espesor en la conversion 1.

La politica del editor se ha restringido posteriormente a geometria editable:
1 y 3: espesor; 4 y 6: largo y alto; 5: longitud de acero por m2; 7: alto y
ancho de ventana; 8: profundidad y separacion. Las conversiones 2 y 9 no tienen
entradas directas. Densidades, masas unitarias y factores GWP se muestran en
gris como hipotesis de solo lectura, conservando sus valores guardados o por
defecto. En hormigon armado solo es editable el espesor; densidad y ambos
factores GWP quedan visibles en gris. La tabla siguiente documenta las celdas
del archivo original, no una lista de permisos del editor actual.

| Conversion | Entradas desbloqueadas (valores del libro) | Factor GWP desbloqueado | Celda verde | Cantidad aplicada por la web |
| --- | --- | --- | --- | --- |
| 1 | D9 espesor = 0.15 m | D12 = 161.38 /m3 | D10 = D9*D8 | D10, m3/m2 |
| 2 | Ninguna entrada geometrica | K11 = 420 /unidad | K9 = 10.5 m2, fijo | 1/K9, unidades/m2 |
| 3 | D19 densidad = 1437 kg/m3; D20 espesor = 0.001 m | D23 = 0.15 /kg | D21 = D19*D20 | D21, kg/m2 |
| 4 | K20 largo = 0.215 m; K21 alto = 0.06 m | K25 = 1.18 /unidad | K23 = 1/(K20*K21) | K23, unidades/m2 |
| 5 | D29 masa lineal = 45 kg/m; D30 longitud = 1.5 m/m2 | D33 = 0.35 /kg | D31 = D29*D30 | D31, kg/m2 |
| 6 | K31 largo = 0.44 m; K32 alto = 0.215 m | K36 = 1.18 /unidad | K34 = 1/(K31*K32) | K34, unidades/m2 |
| 7 | D39 alto = 1.5 m; D40 ancho = 1.5 m; D44 masa lineal = 1.974 kg/m | D48 = 0.12, etiquetado /m | D46 = 2*(D39+D40)/(D39*D40)*D44 | D45 = 2*(D39+D40)/(D39*D40), m/m2; D46 es masa intermedia kg/m2 |
| 8 | K50 profundidad = 0.3 m; K51 separacion = 1.2 m | K55 = 1.18 /m2 | K52 = K50/K51 | K52, m2/m2, solo para unidad m2 |
| 9 | Q52 masa superficial = 10 kg/m2 | Q55 = 9.01 /kg | Q53 = Q52*K52 | Q53, kg/m2; K52 depende de conversion 8 |

Todos los factores GWP de la tabla estan expresados en kgCO2e por la unidad
indicada. El GWP se muestra y calcula en la tabla principal, no dentro del
resultado de cantidad de las conversiones numeradas. Aplicar una conversion
cambia solo la cantidad, nunca el factor GWP. Se ignoran los antiguos factores
guardados dentro de los parametros de conversion. Las entradas blancas
guardadas previamente prevalecen sobre los valores iniciales del libro.

## Hormigon armado

Entradas desbloqueadas: R8 espesor = 0.2 m; R9 densidad = 2400 kg/m3;
R17 GWP acero = 1.6 kgCO2e/kg; R23 GWP hormigon = 90 kgCO2e/m2.
R13 = 0.015 (1.5%) esta bloqueada. R26 no tiene el relleno verde de las
conversiones numeradas: usa tema 0, tint -0.249977111117893 y esta bloqueada.

`R26 = R23 + R8*R9*R13*R17 = 101.52 kgCO2e/m2`.

R23 ya esta convertido a m2. Si cambia el espesor, debe revisarse tambien ese
GWP del hormigon; el propio libro indica usar el conversor de m3 para este paso.
Los antiguos parametros web por m3 se transforman a m2 al abrir el editor.
Al aplicar, el GWP sustituye el factor de esa fila; espesor y densidad se usan
tambien en su masa para A4. Cantidad se establece al area de la unidad funcional.
El Result refleja esa cantidad declarada en m2 por area funcional; el espesor
no convierte la cantidad a m3 en este caso especial.

## Area de la unidad funcional

La unidad funcional tiene un area numerica positiva, 1 m2 por defecto.
Los conversores puros siguen calculando por m2; el editor multiplica su salida
una sola vez por el area funcional. La relacion de superficie de 8 a 9 sigue
siendo por m2, evitando una doble multiplicacion. En hormigon armado, el factor
aplicado sigue siendo por m2 y se multiplica por Cantidad (el area funcional).

Cambiar el area escala las cantidades existentes y las emisiones de las filas.
Los totales de proyecto se normalizan de nuevo por m2 antes de multiplicar por
las areas reales de fachada, por lo que no cambian con la unidad funcional.
El catalogo guarda `functionalUnitArea`, `functionalUnitLabel` y las emisiones
por esa unidad funcional. Las fichas antiguas sin area numerica conservan la
base 1; la exportacion/importacion JSON conserva los nuevos campos.

Prueba: `node tools/test-functional-unit.cjs`.

## Excepciones dimensionales

- Conversion 2: copiar K9 como Cantidad multiplicaria en vez de dividir.
  Se destaca K9 como en Excel, pero se aplica su inversa para obtener K11/K9.
- Conversion 7: D48 esta etiquetado por metro y Timber esta declarado en m.
  Por eso la web aplica D45 (longitud de marco en m por unidad funcional);
  D46 es una masa intermedia que no coincide con la unidad del EPD. El GWP
  permanece en la tabla y no se muestra en el resultado de conversion.
- Conversion 8 para materiales en kg: no se aplica K52 directamente; se usa
  Q53 de la conversion 9.

El mapa de celdas esta codificado en `CONVERSION_DEFS` de `app.js`.
La web no lee el archivo XLSM en tiempo de ejecucion; al cambiar el libro,
hay que volver a verificar este mapa. No se asigna una entrada principal
inventada donde el sombreado original no establece tal prioridad.