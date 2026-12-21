using System.Collections.Generic;
using System.Runtime.Serialization;
namespace Acme.Contracts;
[DataContract(Namespace = "http://schemas.datacontract.org/2004/07/Catalog.Contracts")]
public class Product
{
    [DataMember] public string? Name { get; set; }
    [DataMember] public Dictionary<string, decimal>? Prices { get; set; }
    [DataMember] public string[]? Tags { get; set; }
}
