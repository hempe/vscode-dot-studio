module FsOrder.Report

open FsOrder.Geometry

let describe shape = sprintf "%.2f" (Area.area shape)
