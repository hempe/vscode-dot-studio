module FsOrder.Geometry.Area

open FsOrder

let area shape =
    match shape with
    | Circle r -> System.Math.PI * r * r
    | Square s -> s * s
