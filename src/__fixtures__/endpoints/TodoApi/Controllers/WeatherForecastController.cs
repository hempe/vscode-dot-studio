using Microsoft.AspNetCore.Mvc;

namespace TodoApi.Controllers;

[ApiController]
[Route("api/[controller]")]
public class WeatherForecastController : ControllerBase
{
    [HttpGet]
    public IEnumerable<string> Get() => ["Sunny", "Rainy"];

    [HttpGet("{city}")]
    public string GetForCity(string city) => $"Sunny in {city}";

    [HttpPost]
    public IActionResult Post([FromBody] string forecast) => Ok(forecast);

    [HttpGet("~/health")]
    public string Health() => "ok";

    [Route("[action]")]
    [HttpGet]
    public string Ping() => "pong";
}
