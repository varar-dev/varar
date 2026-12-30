# Images

A paragraph that is only an image is the slot of the step before it (ADR 0023).
The comparator in this bundle decodes nothing and opens nothing: a "drawing" is
a word, and it is the right one when it is the image's alt text.

## The same picture

I draw a *circle*. It looks like this:

![circle](shapes/circle.svg)

## Another picture

I draw a *square*. It looks like this:

![circle](shapes/circle.svg)

## A picture of the difference

I draw a *square*. As a bitmap it looks like this:

![circle](shapes/circle.png "A circle")

## Offsets count UTF-16 units

I draw a *circle*. It looks like this:

![🔵 g](shapes/circle.svg)

## A number and a picture

I draw a *triangle*. It has 3 corners and looks like this:

![triangle](<shapes/a triangle.svg>)

## A wrong number and a wrong picture

I draw a *square*. It has 3 corners and looks like this:

![triangle](shapes/triangle.svg)

## A picture as input

I trace this:

![triangle](shapes/triangle.svg)

It looks like this:

![triangle](shapes/triangle.svg)

## No comparator

I draw a *circle*. As a photo it looks like this:

![circle](shapes/circle.jpg)

## An extension that says nothing

I draw a *circle*. It looks like this:

![circle](shapes/circle.shape)

## A picture on the web

I draw a *circle*. It looks like this:

![circle](https://example.com/shapes/circle.svg)

## A picture from the root

I draw a *circle*. It looks like this:

![circle](/shapes/circle.svg)

## A picture outside the project

I draw a *circle*. It looks like this:

![circle](../shapes/circle.svg)

## Nothing returned

I draw a *circle*. I forget what it looks like:

![circle](shapes/circle.svg)

## A picture in a sentence

I draw a *circle*.
![circle](shapes/circle.svg)

## A picture after prose

Some circles are rounder than others.

![circle](shapes/circle.svg)

## A picture after a heading

![circle](shapes/circle.svg)
