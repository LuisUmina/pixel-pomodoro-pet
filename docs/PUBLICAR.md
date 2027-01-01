# Cómo publicar una versión

Guía para sacar una versión nueva de Pixel Pomodoro Pet para Windows.

## Las piezas

| Pieza | Qué es |
| --- | --- |
| **Versión** | El número en `package.json`. Es el único lugar donde se escribe; el instalador lo lee de ahí. |
| **Etiqueta** (*tag*) | Un nombre fijo que se le pone a un commit, como `v0.2.0`. Dice "esta es la 0.2.0". |
| **Flujo** (*workflow*) | `.github/workflows/release.yml`. Instrucciones que GitHub ejecuta en una máquina Windows suya al recibir la etiqueta. |
| **Instalador** | El `.exe` que resulta. Lleva la app completa: nadie necesita Node ni Rust para usarla. |
| **Release** | La página de GitHub donde la gente lo descarga. Nace como borrador, que solo ves tú. |

## Los pasos

1. **Sube el número.** En una rama nueva:

   ```bash
   npm version 0.3.0 --no-git-tag-version
   ```

   Haz commit, abre el pull request y fusiónalo.

2. **Pon la etiqueta**, ya con `main` actualizado:

   ```bash
   git switch main
   git pull
   git tag v0.3.0
   git push origin v0.3.0
   ```

3. **Espera al flujo** en la pestaña *Actions*. Compila, corre los tests,
   instala la app en una máquina limpia, comprueba que abre y la desinstala.

4. **Prueba el borrador.** En *Releases*, descarga el `.exe`, instálalo y úsalo
   un rato.

5. **Publica.** Edita el borrador, revisa las notas y pulsa *Publish release*.

## Qué número poner

`MAYOR.MENOR.PARCHE`:

- **Parche** (0.2.0 → 0.2.1): solo arreglos.
- **Menor** (0.2.1 → 0.3.0): algo nuevo.
- **Mayor** (0.9.0 → 1.0.0): un cambio grande. La 1.0.0 suele decir "ya lo
  considero estable".

## Si algo sale mal

- **La etiqueta no coincide con `package.json`:** el flujo se detiene al
  principio y lo dice. Borra la etiqueta y ponla de nuevo después de corregir
  el número:

  ```bash
  git push origin --delete v0.3.0
  git tag -d v0.3.0
  ```

- **El flujo falla:** no se crea ningún borrador. Corrige, fusiona, borra la
  etiqueta como arriba y vuelve a ponerla.
- **El borrador no te convence:** bórralo. Nadie más lo ha visto.
- **Ya está publicada y tiene un fallo:** no reemplaces el archivo. Saca un
  parche, por ejemplo la 0.3.1.

## El aviso de Windows

Al abrir el instalador, Windows puede mostrar "Windows protegió su PC", porque
no está firmado con un certificado de pago. Se continúa con *Más información* →
*Ejecutar de todas formas*.

## Instalar encima de una versión anterior

Las tareas, el historial y los ajustes se guardan en otra carpeta, así que
actualizar no los borra.

La app no se actualiza sola, pero avisa: una vez al día pregunta a GitHub cuál
es la última versión publicada. Por eso el aviso les llega a todos sin que
tengas que hacer nada más que publicar. Los borradores no cuentan.
